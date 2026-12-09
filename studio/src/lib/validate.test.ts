import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { validate, LIMITS } from "./validate";
import type { Design } from "./model";

const DESIGNS = join(import.meta.dir, "../../../designs");
const names = readdirSync(DESIGNS).filter((n) => existsSync(join(DESIGNS, n, "design.json")));
// a design for another board (designs/index.json "board") is checked against that board's limits (boards/index.json)
const INDEX = JSON.parse(readFileSync(join(DESIGNS, "index.json"), "utf8")) as { name: string; board?: string }[];
const BOARDS = JSON.parse(readFileSync(join(DESIGNS, "../boards/index.json"), "utf8")).boards as { id: string; limits?: Partial<typeof LIMITS> }[];
const NC28 = { ...LIMITS };
const limitsFor = (n: string) => ({ ...NC28, ...(BOARDS.find((b) => b.id === INDEX.find((d) => d.name === n)?.board)?.limits ?? {}) });

describe("every shipped design passes the checks", () => {
  for (const n of names) test(n, () => {
    const d = JSON.parse(readFileSync(join(DESIGNS, n, "design.json"), "utf8")) as Design;
    const files = existsSync(join(DESIGNS, n, "assets")) ? readdirSync(join(DESIGNS, n, "assets")) : [];
    const ctx = { fonts: files.filter((f) => /\.(ttf|otf)$/i.test(f)), images: files.filter((f) => /\.(png|jpe?g|gif|bmp)$/i.test(f)) };
    Object.assign(LIMITS, limitsFor(n));
    try { expect(validate(d, "design", ctx)).toEqual([]); } finally { Object.assign(LIMITS, NC28); }
  });
});

describe("mistakes are caught, with where and what to do", () => {
  const msg = (v: unknown, scope: "page" | "design" = "page", ctx = {}) => validate(v, scope, ctx).map((p) => `${p.severity} ${p.path.join(".")}: ${p.message}`);
  const page = (widgets: unknown[]) => ({ id: "main", widgets });
  test("a typo in a key suggests the right one", () => {
    expect(msg(page([{ type: "text", colr: "#FF0000" }]))).toEqual(['warning widgets.0.colr: a widget has no "colr" (the board ignores it): did you mean "color"?']);
  });
  test("a typo in a type", () => {
    expect(msg(page([{ type: "txt" }]))[0]).toContain('did you mean "text"');
  });
  test("a condition the board cannot read", () => {
    expect(msg(page([{ type: "box", when: [{ if: "band >= 4", bg: "#FF0000" }] }]))[0]).toContain('error widgets.0.when.0.if: the board does not know the condition "band >= 4"');
  });
  test("a placeholder that shows nothing", () => {
    expect(msg(page([{ type: "text", text: "PM {pm2.5}" }]))[0]).toContain("did you mean {pm25}");
  });
  test("numbers, ranges, colours, align", () => {
    const m = msg(page([{ type: "text", x: "left", size: 300, color: "red", align: "middle" }]));
    expect(m).toContain('error widgets.0.x: x must be a number, not "left"');
    expect(m).toContain("warning widgets.0.size: size 300 is outside 4…200: the board uses 200");
    expect(m.some((s) => s.includes('"red" is not a colour'))).toBe(true);
    expect(m.some((s) => s.includes('align "middle"'))).toBe(true);
  });
  test("taps to a page that does not exist, palette names, assets", () => {
    const d = { pages: [{ id: "main", widgets: [{ type: "box", on_click: "page:setings", bg: "$brand" }, { type: "text", font: "comic.ttf" }, { type: "image", src: "logo.png" }] }, { id: "settings", widgets: [] }] };
    const m = msg(d, "design", { fonts: ["kanit500.ttf"], images: [] });
    expect(m.some((s) => s.includes('no page "setings"'))).toBe(true);
    expect(m.some((s) => s.includes('no colour "brand" in the palette'))).toBe(true);
    expect(m.some((s) => s.includes('font "comic.ttf" is not in the design\'s assets'))).toBe(true);
    expect(m.some((s) => s.includes('image "logo.png" is not in the design\'s assets'))).toBe(true);
  });
  test("one page checked alone uses the design's palette", () => {
    const pg = page([{ type: "box", bg: "$disc" }, { type: "text", color: "$nope" }]);
    const m = msg(pg, "page", { palette: { disc: "#0E1517" } });
    expect(m.some((s) => s.includes('"disc"'))).toBe(false);
    expect(m.some((s) => s.includes('no colour "nope" in the palette'))).toBe(true);
    expect(msg(pg, "page").some((s) => s.includes("palette"))).toBe(false);   // no palette known: not judged
  });
  test("the board's limits", () => {
    const rains = Array.from({ length: 5 }, () => ({ type: "rain" }));
    expect(msg(page(rains)).some((s) => s.includes("more than 4 rains"))).toBe(true);
    const dup = { pages: [{ id: "a", widgets: [] }, { id: "a", widgets: [] }] };
    expect(msg(dup, "design").some((s) => s.includes('two pages are called "a"'))).toBe(true);
  });
});
