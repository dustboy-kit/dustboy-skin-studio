// bun test (in studio/): the YAML view must give back exactly the design it was made from.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import type { Design, Widget } from "./model";
import { join } from "node:path";
import { toYaml, readYaml, patchYaml, rangeOf, pathAt, lineOf } from "./yamlview";
import { parseCond, formatCond, holdsNow } from "./rules";

const DESIGNS = join(import.meta.dir, "../../../designs");
const names = readdirSync(DESIGNS).filter((n) => existsSync(join(DESIGNS, n, "design.json")));
const load = (n: string): Design => JSON.parse(readFileSync(join(DESIGNS, n, "design.json"), "utf8")) as Design;

describe("every shipped design survives YAML both ways", () => {
  test("there are designs to test", () => expect(names.length).toBeGreaterThanOrEqual(15));
  for (const n of names) test(n, () => {
    const d = load(n);
    const r = readYaml(toYaml(d));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toEqual(d);
    // and each page on its own
    for (const p of d.pages) { const rp = readYaml(toYaml(p)); expect(rp.ok && rp.value).toEqual(p); }
  });
});

describe("canvas edits keep what the user typed", () => {
  const typed = `# my status line
type: text
x: 12       # left edge
y: 196
text: "{band_en}"
when:
  - if: band>=4   # bad air
    blink_ms: 500
`;
  test("a moved widget keeps every comment", () => {
    const v = readYaml(typed); if (!v.ok) throw new Error(v.error);
    const out = patchYaml(typed, { ...v.value, x: 40, y: 200 });
    expect(out).toContain("# my status line");
    expect(out).toContain("# left edge");
    expect(out).toContain("# bad air");
    const back = readYaml(out); expect(back.ok && back.value).toEqual({ ...v.value, x: 40, y: 200 });
  });
  test("a new key, a removed key, a rule added at the end", () => {
    const v = readYaml(typed); if (!v.ok) throw new Error(v.error);
    const next = { ...v.value, color: "#CD0000", when: [...v.value.when, { if: "nodata", hidden: 1 }] };
    delete next.y;
    const out = patchYaml(typed, next);
    expect(out).toContain("# bad air");
    const back = readYaml(out); expect(back.ok && back.value).toEqual(next);
  });
  test("an item removed from the middle of a list still gives the right value", () => {
    const d = { widgets: [{ type: "box", x: 1 }, { type: "box", x: 2 }, { type: "box", x: 3 }] };
    const out = patchYaml(toYaml(d), { widgets: [d.widgets[0], d.widgets[2]] });
    const back = readYaml(out); expect(back.ok && back.value).toEqual({ widgets: [d.widgets[0], d.widgets[2]] });
  });
  test("broken previous text falls back to fresh YAML", () => {
    expect(readYaml(patchYaml("a: [1,", { a: 1 }))).toEqual({ ok: true, value: { a: 1 } });
  });
});

describe("errors point at the line", () => {
  test("an unquoted colour is caught (YAML would read it as a comment)", () => {
    const r = readYaml("type: text\ncolor: #00FF41\n");
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.line).toBe(2); expect(r.error).toContain('"#00FF41"'); }
  });
  test("bad indentation reports a line", () => {
    const r = readYaml("widgets:\n  - type: box\n   x: 3\n");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.line).toBeGreaterThan(0);
  });
});

describe("text <-> path", () => {
  const d = { widgets: [{ type: "box", x: 1, children: [{ type: "text", text: "hi" }] }, { type: "text", text: "two" }] };
  const t = toYaml(d);
  test("the range of a nested widget covers its text", () => {
    const r = rangeOf(t, ["widgets", 0, "children", 0])!;
    expect(t.slice(r[0], r[1])).toContain("hi");
  });
  test("a cursor inside a widget gives its path", () => {
    const at = t.indexOf("two");
    expect(pathAt(t, at).slice(0, 2)).toEqual(["widgets", 1]);
    expect(lineOf(t, at)).toBeGreaterThan(1);
  });
});

describe("every when-condition in the designs fits the rule builder", () => {
  const conds: string[] = [];
  const walk = (ws: Widget[] = []) => ws.forEach((w) => { (w.when ?? []).forEach((c) => { if (c.if) conds.push(c.if); }); walk(w.children); });
  for (const n of names) load(n).pages.forEach((p) => walk(p.widgets));
  test(`${conds.length} conditions parse and print back the same`, () => {
    expect(conds.length).toBeGreaterThan(10);
    for (const c of conds) { const p = parseCond(c); expect(p).not.toBeNull(); expect(formatCond(p!)).toBe(c); }
  });
  test("the simulator check follows the engine", () => {
    const sim = { pm25: 58, pm10: 81, temp: 32, hum: 62, wifi: 1, clock: "23:18" };
    expect(holdsNow(parseCond("band>=4")!, sim)).toBe(true);
    expect(holdsNow(parseCond("band==3")!, sim)).toBe(false);
    expect(holdsNow(parseCond("nodata")!, { ...sim, nodata: true })).toBe(true);
    expect(holdsNow(parseCond("band==0")!, { ...sim, nodata: true })).toBe(true);   // no reading = band 0
    expect(holdsNow(parseCond("pm25>=10")!, { ...sim, nodata: true })).toBe(false);
    expect(holdsNow(parseCond("hour>=20")!, sim)).toBe(true);
    expect(holdsNow(parseCond("wifi==0")!, { ...sim, wifi: 0 })).toBe(true);
  });
});
