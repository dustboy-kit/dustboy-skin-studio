// The WebAssembly compiler (compiler/nc28c.zig) must agree with this TypeScript one on every design.
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { render, read } from "./formats";
import { loadNc28c } from "../../../tools/nc28c-wasm";
import type { Design } from "./model";

const WASM = join(import.meta.dir, "../../../dist/nc28c.wasm");
const DESIGNS = join(import.meta.dir, "../../../designs");
const names = readdirSync(DESIGNS).filter((n) => existsSync(join(DESIGNS, n, "design.json")));
const load = (n: string): Design => JSON.parse(readFileSync(join(DESIGNS, n, "design.json"), "utf8")) as Design;

describe.skipIf(!existsSync(WASM))("nc28c.wasm agrees with the TypeScript compiler", () => {
  const convert = existsSync(WASM) ? loadNc28c(WASM) : null;
  const run = (src: string, from: "json" | "xml" | "yaml" | "js", to: "json" | "xml" | "yaml" | "js", scope: "page" | "design") => {
    const r = convert!(src, from, to, scope);
    if (!r.ok) throw new Error(`line ${r.line}: ${r.error}`);
    return r.text;
  };
  for (const n of names) test(n, () => {
    const d = load(n), json = JSON.stringify(d);
    // writers: byte for byte the same text as the TypeScript compiler
    expect(run(json, "json", "xml", "design")).toBe(render("xml", d, "design"));
    expect(run(json, "json", "js", "design")).toBe(render("js", d, "design"));
    expect(run(json, "json", "json", "design")).toBe(render("json", d, "design"));
    for (const p of d.pages) expect(run(JSON.stringify(p), "json", "xml", "page")).toBe(render("xml", p, "page"));
    // YAML (basic block style): the TypeScript reader reads it back to the same design
    const y = read("yaml", run(json, "json", "yaml", "design"), "design");
    expect(y.ok && y.value).toEqual(d);
    // readers: XML and JS written by the TypeScript compiler come back as the same design
    expect(JSON.parse(run(render("xml", d, "design"), "xml", "json", "design"))).toEqual(d);
    expect(JSON.parse(run(render("js", d, "design"), "js", "json", "design"))).toEqual(d);
  });
  test("errors say what and where, like the TypeScript compiler", () => {
    const bad = convert!('<page id="m">\n  <text x="1">\n</page>\n', "xml", "json", "page");
    expect(bad.ok).toBe(false);
    if (!bad.ok) { expect(bad.error).toContain("expected </text>, found </page>"); expect(bad.line).toBe(3); }
    const num = convert!('<page id="m">\n  <box x="left"/>\n</page>\n', "xml", "json", "page");
    expect(num.ok).toBe(false);
    if (!num.ok) { expect(num.error).toContain("x must be a number"); expect(num.line).toBe(2); }
    const code = convert!("export default { x: 1 + 2 };", "js", "json", "page");
    expect(code.ok).toBe(false);
    const json = convert!('{\n  "a": 1,\n  "b": [1, 2,]\n}', "json", "xml", "page");
    expect(json.ok).toBe(false);
    if (!json.ok) expect(json.line).toBe(3);
  });
});
