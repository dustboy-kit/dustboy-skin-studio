// The pinned kit in the preview: "sim pin=1 pin_name=Kit-07 pin_pm25=31 pin_pm10=38 pin_age=3" (design_do / sim_set).
/** the kit pinned on Settings > DustBoy nearby: 0 none, 1 heard, 2 silent (not heard for 30 s) */
export type PinSim = { state: 0 | 1 | 2; name: string; pm25: number; pm10: number; age: number };
export const PIN_DEFAULT: PinSim = { state: 0, name: "Kit-07", pm25: 31, pm10: 38, age: 3 };

let last: PinSim = PIN_DEFAULT;   // later lines change only what they name
export function pinFromArgs(a: Record<string, unknown>, cur: PinSim = last): PinSim {
  const p = { ...cur };
  const v = a.pin;
  if (v !== undefined) {
    const s = v === "none" || v === "off" || v === false ? 0 : v === "heard" || v === "on" || v === true ? 1 : v === "silent" ? 2 : Number(v);
    if (s !== 0 && s !== 1 && s !== 2) throw new Error("pin: 0 none, 1 heard, 2 silent");
    p.state = s;
  }
  if (typeof a.pin_name === "string") p.name = a.pin_name;
  for (const [k, f] of [["pin_pm25", "pm25"], ["pin_pm10", "pm10"], ["pin_age", "age"]] as const) if (typeof a[k] === "number") p[f] = a[k] as number;
  last = p;
  return p;
}
