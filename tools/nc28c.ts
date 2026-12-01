#!/usr/bin/env bun
// nc28c: the NC28 design compiler. One design, four ways to write it (YAML, XML, JSON, JS), and a build
// that turns any of them into the .skin.wasm the board runs. Same code as the Studio's code view
// (studio/src/lib/formats.ts), so a file means the same thing in both.
//
//   bun tools/nc28c.ts convert designs/matrix/design.json --to yaml -o matrix.yaml
//   bun tools/nc28c.ts convert matrix.yaml --to xml
//   bun tools/nc28c.ts build matrix.yaml --assets designs/matrix/assets -o matrix.skin.wasm
//   bun tools/nc28c.ts check matrix.xml
//   bun tools/nc28c.ts build bands.gen.js --run -o bands.skin.wasm   # JS that computes a design (loops): run on purpose
//
// A .js file is read as data (export default { … }) and never run, unless you pass --run.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { render, read, rangeAt, FORMATS, type Fmt, type Scope } from "../studio/src/lib/formats";
import { validate, type Problem } from "../studio/src/lib/validate";
import { isObj } from "../studio/src/lib/model";

const ROOT = resolve(import.meta.dir, "..");
const ENGINE = join(ROOT, "dist/engine.skin.wasm");

function fail(msg: string): never { console.error(`nc28c: ${msg}`); process.exit(1); }
function fmtOf(path: string): Fmt {
  const e = extname(path).toLowerCase();
  if (e === ".yaml" || e === ".yml") return "yaml";
  if (e === ".xml") return "xml";
  if (e === ".json") return "json";
  if (e === ".js" || e === ".mjs") return "js";
  fail(`${path}: unknown format (use .yaml .xml .json .js)`);
}
const scopeOf = (fmt: Fmt, text: string): Scope =>
  fmt === "xml" ? (/<design[\s>]/.test(text.slice(0, text.search(/<page[\s>]/) >>> 0)) ? "design" : "page") : /(^|\n)\s*"?pages"?\s*:/.test(text) ? "design" : "page";

async function load(path: string, run: boolean): Promise<{ value: unknown; scope: Scope; text: string; fmt: Fmt }> {
  if (!existsSync(path)) fail(`${path}: no such file`);
  const fmt = fmtOf(path), text = readFileSync(path, "utf8");
  if (fmt === "js" && run) {   // code that computes a design: the user asked for it to run
    const mod: { default?: unknown } = await import(pathToFileURL(resolve(path)).href);
    const out = typeof mod.default === "function" ? await (mod.default as () => unknown)() : mod.default;
    if (!isObj(out)) fail(`${path}: export default must be a design object (or a function returning one)`);
    const scope: Scope = Array.isArray(out.pages) ? "design" : "page";
    return { value: out, scope, text: render("yaml", out, scope), fmt: "yaml" };   // problems point into its YAML form
  }
  const scope = scopeOf(fmt, text);
  const r = read(fmt, text, scope);
  if (!r.ok) fail(`${path}:${r.line}: ${r.error}${fmt === "js" ? "  (code? add --run to execute it)" : ""}`);
  return { value: r.value, scope, text, fmt };
}

/** the compiler's checks, printed like any compiler: file:line:col: severity: message */
function report(file: string, fmt: Fmt, text: string, problems: Problem[]): number {
  for (const p of problems) {
    let at: [number, number] | null = null;
    for (let n = p.path.length; n >= 0 && !at; n--) at = rangeAt(fmt, text, p.path.slice(0, n));
    const before = text.slice(0, at ? at[0] : 0).split("\n");
    console.error(`${file}:${before.length}:${before[before.length - 1].length + 1}: ${p.severity}: ${p.message}`);
  }
  return problems.filter((p) => p.severity === "error").length;
}
const assetsCtx = (dir: string) => {
  const files = existsSync(dir) ? readdirSync(dir) : null;
  return files ? { fonts: files.filter((f) => /\.(ttf|otf)$/i.test(f)), images: files.filter((f) => /\.(png|jpe?g|gif|bmp)$/i.test(f)) } : {};
};

/** the same shape checks as the Studio before it accepts a design */
function check(v: unknown, scope: Scope): string | null {
  const page = (p: unknown, where: string) => !isObj(p) ? `${where} must be a map` : typeof p.id !== "string" || !p.id ? `${where} needs an id`
    : !Array.isArray(p.widgets) ? `${where} needs widgets` : p.widgets.some((w) => !isObj(w)) ? `every widget in ${where} must be a map` : null;
  if (scope === "page") return page(v, "the page");
  if (!isObj(v) || !Array.isArray(v.pages) || !v.pages.length) return "the design needs pages";
  for (let i = 0; i < v.pages.length; i++) { const why = page(v.pages[i], `page ${i + 1}`); if (why) return why; }
  return null;
}

const args = process.argv.slice(2);
const cmd = args[0];
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const input = args[1];
const run = args.includes("--run");

if (!cmd || !input || ["-h", "--help"].includes(cmd)) {
  console.log(`nc28c: compile NC28 designs between YAML, XML, JSON, JS, and to .skin.wasm
  convert <in> --to ${FORMATS.map((f) => f.id).join("|")} [-o out]
  build   <in> [--assets dir] [-o out.skin.wasm]
  check   <in>
  --run   a .js input is executed (default export: design or function); without it, .js is data only`);
  process.exit(cmd ? 0 : 1);
}

const { value, scope, text, fmt } = await load(input, run);
const why = check(value, scope);
const assetsDir = resolve(opt("--assets") ?? join(dirname(input), "assets"));
const problems = why ? [] : validate(value, scope, assetsCtx(assetsDir));

if (cmd === "check") {
  if (why) fail(`${input}: ${why}`);
  const errors = report(input, fmt, text, problems);
  const pages = scope === "design" && isObj(value) && Array.isArray(value.pages) ? value.pages.length : 1;
  const warnings = problems.length - errors;
  console.log(`${input}: ${errors ? `${errors} error${errors > 1 ? "s" : ""}` : "ok"}${warnings ? `, ${warnings} warning${warnings > 1 ? "s" : ""}` : ""} (${scope}, ${pages} page${pages === 1 ? "" : "s"})`);
  if (errors) process.exit(1);
} else if (cmd === "convert") {
  const to = opt("--to");
  const f = FORMATS.find((x) => x.id === to);
  if (!f) fail(`--to needs one of ${FORMATS.map((x) => x.id).join(", ")}`);
  if (why) fail(`${input}: ${why}`);
  const out = render(f.id, value, scope), dest = opt("-o");
  if (dest) { writeFileSync(dest, out); console.error(`${input} -> ${dest} (${f.label}, ${scope})`); } else process.stdout.write(out);
} else if (cmd === "build") {
  if (scope !== "design") fail(`${input}: build needs a whole design (with pages:), this is one page`);
  if (why) fail(`${input}: ${why}`);
  if (report(input, fmt, text, problems)) fail("not built: fix the errors above (warnings are fine)");
  if (!existsSync(ENGINE)) fail(`${ENGINE} missing: run ./build.sh engine first`);
  const assets = assetsDir;
  const name = isObj(value) && typeof value.name === "string" ? value.name : basename(input).replace(/\.[^.]+$/, "");
  const out = resolve(opt("-o") ?? `${name}.skin.wasm`);
  const dir = mkdtempSync(join(tmpdir(), "nc28c-"));
  try {
    writeFileSync(join(dir, "design.json"), JSON.stringify(value));
    if (existsSync(assets)) symlinkSync(assets, join(dir, "assets"));
    // the same packer as ./build.sh and the site: the board checks what it always checks
    const r = spawnSync("python3", [join(ROOT, "sdk/bundle.py"), dir, ENGINE, out], { encoding: "utf8" });
    process.stderr.write(r.stdout + r.stderr);
    if (r.status !== 0) fail(`bundle.py failed (exit ${r.status})`);
    console.error(`${input} -> ${out} (${(readFileSync(out).length / 1024).toFixed(0)} KB)`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
} else fail(`unknown command ${cmd} (convert, build, check)`);
