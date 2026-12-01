#!/usr/bin/env bun
// The design compiler built to WebAssembly (compiler/nc28c.zig -> dist/nc28c.wasm), usable from any JS runtime.
// Library: import { loadNc28c } from "./nc28c-wasm"; const convert = loadNc28c(); convert(src, "json", "xml", "design")
// CLI:     bun tools/nc28c-wasm.ts convert designs/matrix/design.json --to xml [-o out.xml]
import { readFileSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";

export type WFmt = "json" | "xml" | "yaml" | "js";
export type WResult = { ok: true; text: string } | { ok: false; error: string; line: number };
type Exports = {
  memory: WebAssembly.Memory;
  nc28c_alloc(n: number): number; nc28c_free(p: number, n: number): void;
  nc28c_convert(p: number, n: number, from: number, to: number, scope: number): number;
  nc28c_out_ptr(): number; nc28c_out_len(): number; nc28c_err_line(): number;
};
const ID: Record<WFmt, number> = { json: 0, xml: 1, yaml: 2, js: 3 };

export function loadNc28c(path = resolve(import.meta.dir, "../dist/nc28c.wasm")): (src: string, from: WFmt, to: WFmt, scope: "page" | "design") => WResult {
  const inst = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(path)), {});
  const ex = inst.exports as unknown as Exports;
  return (src, from, to, scope) => {
    const bytes = new TextEncoder().encode(src), n = Math.max(1, bytes.length);
    const p = ex.nc28c_alloc(n);
    if (!p) return { ok: false, error: "out of memory", line: 0 };
    new Uint8Array(ex.memory.buffer, p, bytes.length).set(bytes);
    const rc = ex.nc28c_convert(p, bytes.length, ID[from], ID[to], scope === "design" ? 1 : 0);
    const out = new TextDecoder().decode(new Uint8Array(ex.memory.buffer, ex.nc28c_out_ptr(), ex.nc28c_out_len()).slice());
    ex.nc28c_free(p, n);
    return rc === 0 ? { ok: true, text: out } : { ok: false, error: out, line: ex.nc28c_err_line() };
  };
}

if (import.meta.main) {
  const a = process.argv.slice(2), opt = (k: string) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  const [cmd, input] = a, to = opt("--to") as WFmt | undefined;
  const fmts: Record<string, WFmt> = { ".json": "json", ".xml": "xml", ".js": "js", ".mjs": "js" };
  const from = input ? fmts[extname(input).toLowerCase()] : undefined;
  if (cmd !== "convert" || !input || !from || !to || !(to in ID)) {
    console.error("nc28c.wasm: bun tools/nc28c-wasm.ts convert <in.json|.xml|.js> --to json|xml|yaml|js [-o out]");
    process.exit(1);
  }
  const src = readFileSync(input, "utf8");
  const scope = from === "xml" ? (/<design[\s>]/.test(src) ? "design" : "page") : /(^|\n)\s*"?pages"?\s*:/.test(src) ? "design" : "page";
  const r = loadNc28c()(src, from, to, scope);
  if (!r.ok) { console.error(`${input}:${r.line}: ${r.error}`); process.exit(1); }
  const dest = opt("-o");
  if (dest) { writeFileSync(dest, r.text); console.error(`${input} -> ${dest} (nc28c.wasm, ${scope})`); } else process.stdout.write(r.text);
}
void join;
