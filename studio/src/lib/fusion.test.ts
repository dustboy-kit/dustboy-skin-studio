// Fusion in the simulator: closeness, the 65 % / 35 % hysteresis, and what agents send (sim peer=...).
import { describe, expect, test } from "bun:test";
import { closeness, distFor, movePeer, nextState, PEER_DEFAULT, peerFromArgs, peerValues, rssiAt } from "./fusion";
import { parseCond, holdsNow } from "./rules";

describe("fusion", () => {
  test("closeness runs 0 at FAR to 100 at CLOSE", () => {
    const p = { close: -45, far: -75 };
    expect(closeness(-75, p)).toBe(0);
    expect(closeness(-45, p)).toBe(100);
    expect(closeness(-60, p)).toBe(50);
    expect(closeness(-30, p)).toBe(100);
    expect(closeness(-50, { close: -50, far: -55 })).toBe(100);   // under 8 dB apart: not calibrated
  });
  test("enter at 65 %, leave under 35 %", () => {
    expect(nextState(1, 64, true)).toBe(1);
    expect(nextState(1, 65, true)).toBe(2);
    expect(nextState(2, 40, true)).toBe(2);
    expect(nextState(2, 34, true)).toBe(1);
    expect(nextState(2, 90, false)).toBe(0);
  });
  test("the radio model goes both ways", () => {
    for (const r of [-40, -59, -70]) expect(rssiAt(distFor(r))).toBe(r);
  });
  test("agents: close, far, save", () => {
    let p = peerFromArgs(undefined, { peer: "close", peer_pm25: 60 });
    expect(p.state).toBe(2);
    expect(peerValues(p).pm25).toBe(60);
    p = peerFromArgs(p, { peer: "far" });
    expect(p.state).toBe(1);
    p = peerFromArgs(p, { peer_rssi: -50, save: "close" });
    expect(p.close).toBe(-50);
    expect(peerFromArgs(p, { peer: "none" }).state).toBe(0);
    expect(() => peerFromArgs(p, { peer: "maybe" })).toThrow();
  });
  test("conditions the engine knows", () => {
    const sim = { pm25: 10, pm10: 10, temp: 30, hum: 50, wifi: 1, peer: movePeer(PEER_DEFAULT, { on: true, dist: distFor(-45) }) };
    expect(holdsNow(parseCond("peer==2")!, sim)).toBe(true);
    expect(holdsNow(parseCond("peer_pct>=90")!, sim)).toBe(true);
    expect(holdsNow(parseCond("peer_pm25>=75")!, sim)).toBe(false);
    expect(parseCond("peer_rssi>=-60")?.subj).toBe("peer_rssi");
  });
});
