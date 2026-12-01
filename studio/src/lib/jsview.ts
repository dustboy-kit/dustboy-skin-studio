// JS view of a design: an ES module whose default export is the design as a plain object literal.
//   export default { id: "main", bg: "#000000", widgets: [ { type: "text", x: 12, text: "AIR" } ] };
// Read back WITHOUT running it (a small JSON5-style parser: comments, unquoted keys, '…' strings, trailing
// commas), so it is safe and two-way. Code that computes a design (loops, functions) is a one-way input:
// tools/nc28c.ts --run executes it on purpose.

const IDENT = /^[A-Za-z_$][\w$]*$/;

function lit(v: unknown, pad: string): string {
  if (v === null || typeof v === "boolean" || typeof v === "number") return String(v);
  if (typeof v === "string") return JSON.stringify(v);
  const inner = pad + "  ";
  if (Array.isArray(v)) {
    if (!v.length) return "[]";
    const flat = v.every((x) => x === null || typeof x !== "object") ? `[${v.map((x) => lit(x, inner)).join(", ")}]` : "";
    if (flat && flat.length + pad.length <= 100) return flat;
    return `[\n${v.map((x) => inner + lit(x, inner)).join(",\n")},\n${pad}]`;
  }
  const keys = Object.keys(v as object);
  if (!keys.length) return "{}";
  return `{\n${keys.map((k) => `${inner}${IDENT.test(k) ? k : JSON.stringify(k)}: ${lit((v as Record<string, unknown>)[k], inner)}`).join(",\n")},\n${pad}}`;
}

export function toJs(value: unknown): string {
  return `export default ${lit(value, "")};\n`;
}

// ------------------------------------------------------------------ parser (no eval)
class JsError extends Error { constructor(msg: string, public pos: number) { super(msg); } }
type P = (string | number)[];

function parse(src: string): { value: unknown; ranges: Map<string, [number, number]> } {
  let i = 0;
  const ranges = new Map<string, [number, number]>();
  const ws = () => {
    for (;;) {
      while (i < src.length && /\s/.test(src[i])) i++;
      if (src.startsWith("//", i)) { const e = src.indexOf("\n", i); i = e < 0 ? src.length : e; continue; }
      if (src.startsWith("/*", i)) { const e = src.indexOf("*/", i + 2); if (e < 0) throw new JsError("comment /* is not closed", i); i = e + 2; continue; }
      return;
    }
  };
  const str = (): string => {
    const q = src[i], start = i; i++;
    let out = "";
    while (i < src.length && src[i] !== q) {
      if (src[i] === "\n") throw new JsError("a string cannot span lines (use \\n)", start);
      if (src[i] === "\\") {
        const c = src[++i];
        if (c === "u") { const h = src.slice(i + 1, i + 5); if (!/^[0-9a-fA-F]{4}$/.test(h)) throw new JsError("bad \\u escape", i); out += String.fromCharCode(parseInt(h, 16)); i += 5; continue; }
        out += ({ n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", "0": "\0" } as Record<string, string>)[c] ?? c; i++; continue;
      }
      out += src[i++];
    }
    if (src[i] !== q) throw new JsError("string is not closed", start);
    i++;
    return out;
  };
  const value = (path: P): unknown => {
    ws();
    const c = src[i], start = i;
    if (c === "{") {
      i++;
      const o: Record<string, unknown> = {};
      for (;;) {
        ws();
        if (src[i] === "}") { i++; break; }
        let k: string;
        if (src[i] === '"' || src[i] === "'") k = str();
        else { const m = /^[A-Za-z_$][\w$]*/.exec(src.slice(i)); if (!m) throw new JsError("expected a key", i); k = m[0]; i += k.length; }
        ws();
        if (src[i] !== ":") throw new JsError(`expected : after ${k}`, i);
        i++;
        o[k] = value([...path, k]);
        ws();
        if (src[i] === ",") { i++; continue; }
        if (src[i] === "}") { i++; break; }
        throw new JsError("expected , or }", i);
      }
      ranges.set(path.join("/"), [start, i]);
      return o;
    }
    if (c === "[") {
      i++;
      const a: unknown[] = [];
      for (;;) {
        ws();
        if (src[i] === "]") { i++; break; }
        a.push(value([...path, a.length]));
        ws();
        if (src[i] === ",") { i++; continue; }
        if (src[i] === "]") { i++; break; }
        throw new JsError("expected , or ]", i);
      }
      ranges.set(path.join("/"), [start, i]);
      return a;
    }
    if (c === '"' || c === "'") return str();
    const m = /^(-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?|true|false|null)/.exec(src.slice(i));
    if (!m) throw new JsError(c === "`" ? "template strings are code: use \"…\"" : `unexpected ${c ? `"${c}"` : "end"}: only data (objects, lists, text, numbers) is read here`, i);
    i += m[0].length;
    return m[0] === "true" ? true : m[0] === "false" ? false : m[0] === "null" ? null : Number(m[0]);
  };
  ws();
  const head = /^(export\s+default|module\.exports\s*=)/.exec(src.slice(i));
  if (head) i += head[0].length;
  const v = value([]);
  ws();
  if (src[i] === ";") i++;
  ws();
  if (i < src.length) throw new JsError("only one export default { … } is read; this looks like code (use tools/nc28c.ts --run)", i);
  return { value: v, ranges };
}

export type JsResult = { ok: true; value: unknown } | { ok: false; error: string; line: number };
export function readJs(text: string): JsResult {
  try { return { ok: true, value: parse(text).value }; } catch (e) {
    const pos = e instanceof JsError ? e.pos : 0;
    return { ok: false, error: (e as Error).message, line: text.slice(0, pos).split("\n").length };
  }
}
export function jsRangeOf(text: string, path: P): [number, number] | null {
  try { return parse(text).ranges.get(path.join("/")) ?? null; } catch { return null; }
}
export function jsPathAt(text: string, offset: number): P {
  let best: string | null = null;
  try {
    for (const [k, [a, b]] of parse(text).ranges) if (offset >= a && offset <= b && (best === null || k.length >= best.length)) best = k;
  } catch { return []; }
  return best ? best.split("/").filter((s) => s !== "").map((s) => (/^\d+$/.test(s) ? +s : s)) : [];
}
