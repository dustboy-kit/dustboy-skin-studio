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

test("pin_kids and pin_band follow the pinned kit (Nat 2026-12-11: the Kit for kids gets the playful look)", () => {
  const kid = { pm25: 20, pm10: 20, temp: 30, hum: 60, wifi: 1, pin: { state: 1 as const, name: "DBK-173E5C", pm25: 17, pm10: 17, age: 1 } };
  expect(parseCond("pin_kids")).toEqual({ subj: "pin_kids", op: "==", val: 1 });
  expect(holdsNow(parseCond("pin_kids")!, kid)).toBe(true);
  expect(holdsNow(parseCond("pin_kids")!, { ...kid, pin: { ...kid.pin, name: "NC-902" } })).toBe(false);
  expect(holdsNow(parseCond("pin_kids")!, { ...kid, pin: { ...kid.pin, state: 0 as const } })).toBe(false);
  expect(holdsNow(parseCond("pin_band==2")!, kid)).toBe(true);    // 17 is band 2, good (> 15 and <= 25)
  expect(holdsNow(parseCond("pin_band==1")!, { ...kid, pin: { ...kid.pin, pm25: 9 } })).toBe(true);
  expect(holdsNow(parseCond("pin_band==0")!, { ...kid, pin: { ...kid.pin, pm25: NaN } })).toBe(true);
});
