import { describe, expect, test } from "bun:test";
import { parseCond, formatCond, holdsNow } from "./rules";
import { simGas } from "./sim";

// Gas inputs (boards with an SCD4x and an ENS160): {co2} {eco2} {tvoc} {aqi}, "WAIT" until the first reading.
describe("gas", () => {
  const sim = { pm25: 33, pm10: 46, temp: 31, hum: 65, wifi: 1 };
  test("conditions parse and print back", () => {
    for (const c of ["co2>=1000", "eco2>=1000", "tvoc>=500", "aqi>=4", "co2_wait", "tvoc_wait", "aqi_wait", "eco2_wait"])
      expect(formatCond(parseCond(c)!)).toBe(c);
  });
  test("values rise with PM2.5, none while the sensors warm up", () => {
    expect(simGas(33).co2).toBe(618);
    expect(simGas(33).aqi).toBe(3);
    expect(Number.isNaN(simGas(33, true).tvoc)).toBe(true);
  });
  test("conditions hold as on the board", () => {
    expect(holdsNow(parseCond("co2>=600")!, sim)).toBe(true);
    expect(holdsNow(parseCond("co2_wait")!, sim)).toBe(false);
    expect(holdsNow(parseCond("co2_wait")!, { ...sim, gasWait: true })).toBe(true);
    expect(holdsNow(parseCond("co2>=600")!, { ...sim, gasWait: true })).toBe(false);
  });
});
