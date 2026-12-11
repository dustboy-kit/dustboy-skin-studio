// The pinned kit (Settings > DustBoy nearby, no fusion): conditions, the preview's values, script args.
import { describe, expect, test } from "bun:test";
import { formatCond, holdsNow, parseCond } from "./rules";
import { PIN_DEFAULT, pinFromArgs } from "./pinSim";

const sim = { pm25: 33, pm10: 46, temp: 31, hum: 65, wifi: 1 };

describe("pinned kit", () => {
  test("conditions parse and print back the same", () => {
    for (const c of ["pin==1", "pin>=1", "pin==2", "pin_age>=60", "pin_pm25>=75", "own_pm25<25", "pin_nodata"]) {
      const p = parseCond(c);
      expect(p).not.toBeNull();
      expect(formatCond(p!)).toBe(c);
    }
  });
  test("pin states as the board pushes them", () => {
    const none = { ...sim, pin: { ...PIN_DEFAULT, state: 0 as const } };
    const heard = { ...sim, pin: { ...PIN_DEFAULT, state: 1 as const } };
    const silent = { ...sim, pin: { ...PIN_DEFAULT, state: 2 as const, age: 45 } };
    expect(holdsNow(parseCond("pin>=1")!, none)).toBe(false);
    expect(holdsNow(parseCond("pin==1")!, heard)).toBe(true);
    expect(holdsNow(parseCond("pin==2")!, silent)).toBe(true);
    expect(holdsNow(parseCond("pin_age>=30")!, silent)).toBe(true);
    expect(holdsNow(parseCond("pin_nodata")!, none)).toBe(true);    // nothing pinned: no kit value
    expect(holdsNow(parseCond("pin_nodata")!, heard)).toBe(false);
    expect(holdsNow(parseCond("own_pm25>=30")!, heard)).toBe(true); // this board's own 33
  });
  test("script args change only what they name", () => {
    const a = pinFromArgs({ pin: 1, pin_name: "Kit-07", pin_pm25: 31 }, PIN_DEFAULT);
    expect(a).toEqual({ ...PIN_DEFAULT, state: 1, name: "Kit-07", pm25: 31 });
    const b = pinFromArgs({ pin: "silent", pin_age: 45 }, a);
    expect(b).toEqual({ ...a, state: 2, age: 45 });
    expect(() => pinFromArgs({ pin: 7 }, a)).toThrow();
  });
});
