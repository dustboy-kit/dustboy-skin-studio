// bun test: XML and JSON views give back exactly the design they were made from.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import type { Design, Widget } from "./model";
import { join } from "node:path";
import { render, read, update, rangeAt, pathAt, type Fmt } from "./formats";

const DESIGNS = join(import.meta.dir, "../../../designs");
const names = readdirSync(DESIGNS).filter((n) => existsSync(join(DESIGNS, n, "design.json")));
const load = (n: string): Design => JSON.parse(readFileSync(join(DESIGNS, n, "design.json"), "utf8")) as Design;

for (const fmt of ["xml", "json", "yaml", "js"] as Fmt[]) describe(`${fmt}: every design both ways`, () => {
  for (const n of names) test(n, () => {
    const d = load(n);
    const r = read(fmt, render(fmt, d, "design"), "design");
    if (!r.ok) throw new Error(`${n}: line ${r.line}: ${r.error}`);
    expect(r.value).toEqual(d);
    for (const p of d.pages) { const rp = read(fmt, render(fmt, p, "page"), "page"); if (!rp.ok) throw new Error(rp.error); expect(rp.value).toEqual(p); }
  });
});

describe("xml details", () => {
  const page = { id: "main", bg: "#000000", widgets: [
    { type: "text", x: 12, y: 52, text: "33", size: 14, when: [{ if: "band>=4", color: "#FF3A37", blink_ms: 500 }] },
    { type: "text", x: 1, y: 2, text: 'quote " amp & lt < gt > tab\there\nline2' },
    { type: "box", x: 0, y: 0, w: 10, h: 10, on_click: "page:hi", children: [{ type: "text", text: "child" }] },
    { type: "box", x: "12", odd: true, none: null, list: [1, "a"], when: [] },
  ] };
  const xml = render("xml", page, "page");
  test("types survive: the text \"33\" stays text, x stays a number, odd values are marked", () => {
    const r = read("xml", xml, "page"); if (!r.ok) throw new Error(r.error);
    expect(r.value).toEqual(page);
    expect(xml).toContain('text="33"');
    expect(xml).toContain('types="x:s odd:b none:z"');
  });
  test("readable: conditions and rules are elements", () => {
    expect(xml).toContain('<when if="band>=4" color="#FF3A37" blink_ms="500"/>');
    expect(xml).toContain("<text text=\"child\"/>");
  });
  test("errors say what and where", () => {
    const bad = read("xml", '<page id="m">\n  <text x="1">\n</page>\n', "page");
    expect(bad.ok).toBe(false); if (!bad.ok) { expect(bad.error).toContain("</text>"); expect(bad.line).toBe(3); }
    const num = read("xml", '<page id="m">\n  <box x="left"/>\n</page>\n', "page");
    expect(num.ok).toBe(false); if (!num.ok) { expect(num.error).toContain("x must be a number"); expect(num.line).toBe(2); }
    const lt = read("xml", '<page id="m"><text text="a<b"/></page>', "page");
    expect(lt.ok).toBe(false);
    const scope = read("xml", '<page id="m"/>', "design");
    expect(scope.ok).toBe(false);
  });
  test("comments are allowed in what you type", () => {
    const r = read("xml", '<!-- my page -->\n<page id="m">\n  <!-- title -->\n  <text x="1" text="hi"/>\n</page>\n', "page");
    expect(r.ok && r.value).toEqual({ id: "m", widgets: [{ type: "text", x: 1, text: "hi" }] });
  });
  test("a widget path <-> its element", () => {
    const r = rangeAt("xml", xml, ["widgets", 2, "children", 0])!;
    expect(xml.slice(r[0], r[1])).toBe('<text text="child"/>');
    expect(pathAt("xml", xml, r[0] + 3)).toEqual(["widgets", 2, "children", 0]);
    const d = { abi: 1, pages: [page, { id: "hi", widgets: [{ type: "box", x: 5 }] }] };
    const dx = render("xml", d, "design");
    const r2 = rangeAt("xml", dx, ["pages", 1, "widgets", 0])!;
    expect(pathAt("xml", dx, r2[0] + 2)).toEqual(["pages", 1, "widgets", 0]);
  });
});

describe("json details", () => {
  test("a syntax error gives a line", () => {
    const r = read("json", '{\n  "id": "m",\n  "widgets": [\n    { "x": 1, }\n  ]\n}\n', "page");
    expect(r.ok).toBe(false); if (!r.ok) expect(r.line).toBeGreaterThan(1);
  });
  test("path <-> text works on JSON too", () => {
    const t = render("json", { widgets: [{ type: "box" }, { type: "text", text: "two" }] }, "page");
    expect(pathAt("json", t, t.indexOf("two")).slice(0, 2)).toEqual(["widgets", 1]);
  });
  test("update regenerates for xml/json, keeps comments for yaml", () => {
    expect(read("xml", update("xml", "", { id: "a", widgets: [] }, "page"), "page")).toEqual({ ok: true, value: { id: "a", widgets: [] } });
    expect(update("yaml", "id: a # keep\nwidgets: []\n", { id: "b", widgets: [] }, "page")).toContain("# keep");
  });
});

describe("js details", () => {
  test("hand-written JS data is read without running it", () => {
    const src = String.raw`// my page
export default {
  id: 'main',            /* single quotes are fine */
  widgets: [
    { type: "text", x: 12, y: -3.5, text: 'it\'s "ok"\n2', },   // trailing commas too
  ],
};
`;
    const r = read("js", src, "page");
    expect(r.ok && r.value).toEqual({ id: "main", widgets: [{ type: "text", x: 12, y: -3.5, text: 'it\'s "ok"\n2' }] });
  });
  test("code is refused, not run", () => {
    const r = read("js", "export default { x: 1 + 2 };", "page");
    expect(r.ok).toBe(false);
    const r2 = read("js", "const a = 1;\nexport default { x: a };", "page");
    expect(r2.ok).toBe(false);
  });
  test("path <-> text", () => {
    const t = render("js", { id: "m", widgets: [{ type: "box" }, { type: "text", text: "two" }] }, "page");
    const r = rangeAt("js", t, ["widgets", 1])!;
    expect(t.slice(r[0], r[1])).toContain("two");
    expect(pathAt("js", t, t.indexOf("two")).slice(0, 2)).toEqual(["widgets", 1]);
  });
});
