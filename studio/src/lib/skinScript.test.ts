// Skin script and the snapshot it goes with: what an agent writes, and what it reads back.
import { describe, expect, test } from "bun:test";
import type { Design } from "./model";
import type { SimState } from "./host";

// designTree reads location at load (the site root): give it one before the modules load
(globalThis as { location?: { href: string } }).location ??= { href: "http://127.0.0.1/studio/dist/" };
const { runScript } = await import("./skinScript");
const { fillText, snapshot } = await import("./snapshot");

const D: Design = {
  name: "t", version: "1.0.0", palette: { ink: "#111111" },
  pages: [
    { id: "main", bg: "#000000", widgets: [
      { type: "text", id: "clock", x: 10, y: 5, font: "kanit400.ttf", size: 12, text: "{clock}", color: "#FFFFFF" },
      { type: "box", id: "card", x: 0, y: 40, w: 100, h: 60, bg: "band", children: [{ type: "text", id: "pm", x: 4, y: 4, text: "{pm25}", size: 30, color: "$ink" }] },
      { type: "image", id: "face", x: 200, y: 40, src: "f.png", hidden: 1, when: [{ if: "band==3", hidden: 0 }] },
    ] },
    { id: "hi", show_on: "wake", widgets: [] },
  ],
};
const SIM: SimState = { pm25: 33, pm10: 46, temp: 31, hum: 65, wifi: 1, countdown: 42, clock: "23:18", device: "NC-901", nodata: false };

describe("skin script", () => {
  test("@ref, id and path edits, a removed key, a font shorthand", () => {
    const r = runScript('@1 size=18 font=kanit500\ncard radius=\n0.1.0 text="PM {pm25}"', { ...D, pages: D.pages.map((p) => ({ ...p })) }, 0);
    expect(r.lines.every((l) => l.ok)).toBe(true);
    const w = r.design.pages[0].widgets;
    expect(w[0]).toMatchObject({ size: 18, font: "kanit500.ttf" });
    expect(w[1].radius).toBeUndefined();
    expect(w[1].children![0].text).toBe("PM {pm25}");
    expect(D.pages[0].widgets[0].size).toBe(12);   // the input design is untouched
  });
  test("add inside a box, delete, drawing order; refs stay on their widget", () => {
    const r = runScript('+text in=@2 id=badge text="AI" x=2 y=2\n-@1\n@3 front', D, 0);   // @3 = card's child pm, before -@1 shifts things
    expect(r.lines.map((l) => l.ok)).toEqual([true, true, true]);
    const w = r.design.pages[0].widgets;
    expect(w.map((x) => x.id)).toEqual(["card", "face"]);
    expect(w[0].children!.map((x) => x.id)).toEqual(["badge", "pm"]);   // pm moved to the front of its own list... after badge
    expect(r.touched.length).toBe(2);
  });
  test("sim, page, pageset, design palette; one bad line does not stop the rest", () => {
    const r = runScript("sim pm25=80 wifi=0\npage hi\npageset bg=#101010\ndesign version=1.0.1 palette.ink=#222222\n@99 x=1", D, 0);
    expect(r.sim).toMatchObject({ pm25: 80, wifi: 0 });
    expect(r.page).toBe(1);
    expect(r.design.pages[1].bg).toBe("#101010");
    expect(r.design.version).toBe("1.0.1");
    expect(r.design.palette!.ink).toBe("#222222");
    expect(r.lines[4]).toMatchObject({ ok: false, note: "no widget @99" });
  });
  test("a two-word preset without quotes", () => {
    expect(runScript("sim preset=Very unhealthy", D, 0).sim).toMatchObject({ pm25: 112 });
    expect(runScript('sim preset="Wi-Fi down"', D, 0).sim).toMatchObject({ wifi: 0 });
  });
  test("undo and redo only on their own", () => {
    expect(runScript("undo", D, 0).history).toEqual(["undo"]);
    expect(runScript("undo\n@1 x=1", D, 0).lines[0].ok).toBe(false);
  });
});

describe("snapshot", () => {
  test("filled texts, resolved colours, engine boxes, rules that hold, hidden widgets", () => {
    // geom: n, page, then pg x1 y1 x2 y2 hidden per widget (all pages, drawing order)
    const geom = [4, 0, 0, 10, 5, 40, 22, 0, 0, 0, 40, 99, 99, 0, 0, 4, 44, 50, 80, 0, 0, 200, 40, 299, 139, 1];
    const s = snapshot(D, 0, SIM, geom);
    expect(s.refs.length).toBe(4);
    expect(s.text).toContain('- @1 text#clock "23:18" kanit400/12 #FFFFFF [10,5 31x18]');
    expect(s.text).toContain("- @2 box#card bg=#FFFF00 [0,40 100x60]");
    expect(s.text).toContain('  - @3 text#pm "33" /30 #111111 [4,44 47x37]');
    expect(s.text).toContain("- @4 image#face f.png hidden when(band==3*)");
    expect(fillText("{band_en} {temp.1} {clock}", D, { ...SIM, wifi: 0 })).toBe("Moderate 31.0 42s");
    expect(snapshot(D, 0, { ...SIM, nodata: true }, null).text).toContain("bg=#9AA5AE");
  });
});
