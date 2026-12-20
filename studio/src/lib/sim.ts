// The simulator has no PM1 of its own: 0.7 x PM2.5, about what the PMS sensors report.
export const simPm1 = (pm25: number) => Math.round(pm25 * 0.7);

// Gas (boards with an SCD4x CO2 sensor and an ENS160): no sensors in the simulator either, so the values rise with
// PM2.5 to look plausible. gasWait = the sensors have not sent a reading yet (the ENS160 warms up): every value NaN.
export type Gas = { co2: number; eco2: number; tvoc: number; aqi: number };
export function simGas(pm25: number, gasWait?: boolean): Gas {
  if (gasWait || Number.isNaN(pm25)) return { co2: NaN, eco2: NaN, tvoc: NaN, aqi: NaN };
  const aqi = pm25 <= 15 ? 1 : pm25 <= 25 ? 2 : pm25 <= 37.5 ? 3 : pm25 <= 75 ? 4 : 5;
  return { co2: Math.round(420 + pm25 * 6), eco2: Math.round(450 + pm25 * 5), tvoc: Math.round(60 + pm25 * 3), aqi };
}
