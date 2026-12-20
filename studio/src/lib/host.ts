// Main-thread side of the sandbox: one Worker per skin, every request on a deadline.
// A call over budget (infinite loop) => the Worker is terminated and the skin is unloaded.
import { checkSkin, LIMITS } from "./skinfile";
import SkinWorker from "./skin.worker.ts?worker";

export const K = { PM25: 1, PM10: 2, TEMP: 3, HUM: 4, WIFI: 5, AP_COUNTDOWN: 6, RSSI: 7, HOUR: 8, MINUTE: 9, PM1: 10, BLE: 11, PEER: 12, PEER_RSSI: 13, PEER_PCT: 14, PEER_PM25: 15, PIN: 16, PIN_PM25: 17, PIN_PM10: 18, PIN_AGE: 19, OWN_PM25: 20, CO2: 21, TVOC: 22, AQI: 23, ECO2: 24 } as const;
import { simPm1, simGas } from "./sim";
import { W, H } from "./boards";
export { simPm1 };
export const S = { DEVICE: 0, VERSION: 1, IP: 2, PEER: 3, PIN: 4 } as const;
import { peerValues, type PeerSim } from "./fusion";
export const EV = { HOME: 1, WAKE: 2 } as const;

import { PIN_DEFAULT, type PinSim } from "./pinSim";
export { PIN_DEFAULT, type PinSim };
export type SimState = { pin?: PinSim; pm25: number; pm10: number; temp: number; hum: number; wifi: 0 | 1 | 2; ble?: 0 | 1 | 2; peer?: PeerSim; countdown: number; clock: string; device: string; nodata: boolean; gasWait?: boolean };
import type { Frame, FromWorker } from "./messages";
export type { Frame };
export type Ready = { info: Record<string, string>; initMs: number; assets: { name: string; size: number }[] };

export function simValues(s: SimState): [number, number][] {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.clock.trim());
  const now = new Date();
  const pin = s.pin ?? PIN_DEFAULT, pinned = pin.state >= 1;
  return [
    // like the board: while a kit is pinned, PM2.5 is the kit's (13_skin.yml shown_pm_2_5); own_pm25 is always this board's
    [K.PM25, pinned ? pin.pm25 : s.nodata ? NaN : s.pm25], [K.OWN_PM25, s.nodata ? NaN : s.pm25],
    [K.PIN, pin.state], [K.PIN_PM25, pinned ? pin.pm25 : NaN], [K.PIN_PM10, pinned ? pin.pm10 : NaN], [K.PIN_AGE, pinned ? pin.age : NaN], [K.PM10, s.nodata ? NaN : s.pm10], [K.PM1, s.nodata ? NaN : simPm1(s.pm25)], [K.TEMP, s.nodata ? NaN : s.temp], [K.HUM, s.nodata ? NaN : s.hum],
    ...(() => { const g = simGas(s.nodata ? NaN : s.pm25, s.gasWait); return [[K.CO2, g.co2], [K.ECO2, g.eco2], [K.TVOC, g.tvoc], [K.AQI, g.aqi]] as [number, number][]; })(),
    [K.WIFI, s.wifi], [K.BLE, s.ble ?? 1], [K.AP_COUNTDOWN, s.countdown], [K.RSSI, -55],
    [K.HOUR, m ? +m[1] : now.getHours()], [K.MINUTE, m ? +m[2] : now.getMinutes()],
    ...(() => { const pv = peerValues(s.peer); return [[K.PEER, pv.state], [K.PEER_RSSI, pv.rssi], [K.PEER_PCT, pv.pct], [K.PEER_PM25, pv.pm25]] as [number, number][]; })(),
  ];
}

// A hidden or frozen tab has its timers paused; on return a budget timer can fire before the reply
// that is already waiting. Such a timer fires LATE (the page slept), while a real runaway skin makes
// it fire on time. A late timer re-arms instead of stopping the skin.
const LATE_MS = 250;

export class SkinHost {
  private w: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: number }>();
  onFail: (reason: string) => void = () => {};

  private spawn() {
    this.kill();
    const w = new SkinWorker();
    w.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      if (m.t === "fail") { this.fail(m.reason); return; }
      const p = this.pending.get(m.id);
      if (p) { clearTimeout(p.timer); this.pending.delete(m.id); p.resolve(m); }
    };
    w.onerror = (e) => { e.preventDefault(); this.fail(`worker error: ${e.message}`); };
    this.w = w;
  }
  private fail(reason: string) {
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error(reason)); }
    this.pending.clear();
    this.kill();
    this.onFail(reason);
  }
  kill() {
    this.w?.terminate();
    this.w = null;
    // calls to the old worker can never answer now: cancel them and their budget timers, or a
    // timer left behind would fire later and stop the NEXT worker (seen on every design edit)
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error("reloaded")); }
    this.pending.clear();
  }
  get alive() { return this.w !== null; }

  private call<T>(msg: { t: string } & Record<string, unknown>, budget: number, transfer: Transferable[] = []): Promise<T> {
    if (!this.w) return Promise.reject(new Error("no skin loaded"));
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      const arm = (ms: number): number => {
        const due = performance.now() + ms;
        return window.setTimeout(() => {
          const p = this.pending.get(id);
          if (!p) return;
          if (performance.now() - due > LATE_MS) { p.timer = arm(budget); return; }   // the page slept: not the skin's fault
          this.fail(`${msg.t} took longer than ${budget} ms (stopped)`);
        }, ms);
      };
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer: arm(budget) });
      this.w!.postMessage({ ...msg, id }, transfer);
    });
  }
  private send(msg: Record<string, unknown>) { this.w?.postMessage(msg); }
  private fresh = false;   // first tick after a load rasterises every glyph: it gets the init budget

  /** load a compiled module (optionally the engine + a design bundle). Static checks first. */
  async load(module: WebAssembly.Module, bytes: Uint8Array | null, bundle?: Uint8Array): Promise<Ready> {
    if (bytes) {
      const c = checkSkin(bytes);
      if (!c.ok) throw new Error(c.problems.join("; "));
    }
    this.spawn();
    this.fresh = true;
    return this.call<Ready>({ t: "load", module, bundle: bundle ?? null, w: W, h: H }, LIMITS.budgetInitMs + 2000);
  }
  setSim(s: SimState) {
    for (const [k, v] of simValues(s)) this.send({ t: "num", k, v });
    this.send({ t: "str", k: S.DEVICE, s: s.device });
    this.send({ t: "str", k: S.VERSION, s: "v-studio" });
    this.send({ t: "str", k: S.PEER, s: peerValues(s.peer).name });
    this.send({ t: "str", k: S.PIN, s: (s.pin?.state ?? 0) >= 1 ? s.pin!.name : "" });
  }
  event(ev: number) { this.send({ t: "event", ev }); }
  page(i: number) { this.send({ t: "page", i }); }
  touch(x: number, y: number, p: boolean) { this.send({ t: "touch", x, y, p }); }
  tick(dt: number, full = false, geom = false) {
    // a full or first frame rasterises glyphs (a new page, a reload): it gets the init budget, like skin_init
    const first = this.fresh; this.fresh = false;
    return this.call<{ f: Frame | null; ms: number; actions: number[]; geom: number[] | null }>({ t: "tick", dt, full, geom }, full || first ? LIMITS.budgetInitMs : LIMITS.budgetCallMs);
  }
}

/** The acceptance run a device does before it stores a skin: every key, both events, 60 frames. */
export async function dryRun(module: WebAssembly.Module, bytes: Uint8Array): Promise<{ ok: boolean; report: string[] }> {
  const report: string[] = [];
  const c = checkSkin(bytes);
  report.push(`static checks: ${c.ok ? "pass" : "FAIL"}`);
  if (!c.ok) return { ok: false, report: [...report, ...c.problems.map((p) => "  " + p)] };
  const h = new SkinHost();
  let failed = "";
  h.onFail = (r) => { failed = r; };
  try {
    const r = await h.load(module, bytes);
    report.push(`init ${r.initMs.toFixed(1)} ms (budget ${LIMITS.budgetInitMs})`);
    const states: SimState[] = [
      { pm25: 9, pm10: 13, temp: 29.4, hum: 71, wifi: 1, countdown: 42, clock: "23:18", device: "NC-901", nodata: false },
      { pm25: 112, pm10: 157, temp: 33, hum: 59, wifi: 0, countdown: 42, clock: "", device: "NC-901", nodata: false },
      { pm25: 33, pm10: 46, temp: 31, hum: 65, wifi: 2, countdown: 0, clock: "", device: "NC-901", nodata: true },
    ];
    let worst = 0;
    for (let i = 0; i < LIMITS.dryRunFrames; i++) {
      if (i % 20 === 0) h.setSim(states[i / 20]);
      if (i === 25) h.event(EV.WAKE);
      if (i === 45) h.event(EV.HOME);
      const t = await h.tick(30, i === 0);
      worst = Math.max(worst, t.ms);
    }
    report.push(`${LIMITS.dryRunFrames} frames, worst ${worst.toFixed(1)} ms (budget ${LIMITS.budgetCallMs})`);
    h.kill();
    return { ok: true, report: [...report, "accepted"] };
  } catch (e) {
    h.kill();
    return { ok: false, report: [...report, `REJECTED: ${failed || (e as Error).message}`] };
  }
}
