// One design, three ways to write it. Each format reads back exactly what it wrote.
import { toYaml, readYaml, patchYaml, rangeOf as yRange, pathAt as yPath } from "./yamlview";
import { toXml, readXml, xmlRangeOf, xmlPathAt } from "./xmlview";
import { toJs, readJs, jsRangeOf, jsPathAt } from "./jsview";

export type Fmt = "yaml" | "xml" | "json" | "js";
export type Scope = "page" | "design";
export type ReadResult = { ok: true; value: unknown } | { ok: false; error: string; line: number };
export const FORMATS: { id: Fmt; label: string }[] = [{ id: "yaml", label: "YAML" }, { id: "xml", label: "XML" }, { id: "json", label: "JSON" }, { id: "js", label: "JS" }];

export function render(fmt: Fmt, v: unknown, scope: Scope): string {
  return fmt === "yaml" ? toYaml(v) : fmt === "xml" ? toXml(v, scope) : fmt === "js" ? toJs(v) : JSON.stringify(v, null, 2) + "\n";
}

/** where strict JSON first goes wrong (browsers word JSON.parse errors differently, some give no position) */
function jsonErrorAt(t: string): number {
  let i = 0;
  const ws = () => { while (i < t.length && " \t\n\r".includes(t[i])) i++; };
  const fail = () => { throw i; };
  const lit = (w: string) => { if (t.startsWith(w, i)) i += w.length; else fail(); };
  const str = () => { i++; while (i < t.length && t[i] !== '"') { if (t[i] === "\\") i++; else if (t[i] < " ") fail(); i++; } if (t[i] !== '"') fail(); i++; };
  const num = () => { const m = /^-?(0|[1-9]\d*)(\.\d+)?([eE][-+]?\d+)?/.exec(t.slice(i)); if (!m) fail(); i += m![0].length; };
  const val = (): void => {
    ws();
    const c = t[i];
    if (c === "{") { i++; ws(); if (t[i] === "}") { i++; return; } for (;;) { ws(); if (t[i] !== '"') fail(); str(); ws(); if (t[i] !== ":") fail(); i++; val(); ws(); if (t[i] === ",") { i++; continue; } if (t[i] === "}") { i++; return; } fail(); } }
    if (c === "[") { i++; ws(); if (t[i] === "]") { i++; return; } for (;;) { val(); ws(); if (t[i] === ",") { i++; continue; } if (t[i] === "]") { i++; return; } fail(); } }
    if (c === '"') return str();
    if (c === "t") return lit("true");
    if (c === "f") return lit("false");
    if (c === "n") return lit("null");
    return num();
  };
  try { val(); ws(); if (i < t.length) fail(); return -1; } catch (p) { return typeof p === "number" ? p : 0; }
}

function readJson(text: string): ReadResult {
  try { return { ok: true, value: JSON.parse(text) }; } catch (e) {
    const at = jsonErrorAt(text);
    const line = at >= 0 ? text.slice(0, at).split("\n").length : 1;
    const near = at >= 0 ? text.slice(at, at + 12).split("\n")[0] : "";
    return { ok: false, line, error: near ? `JSON stops making sense at "${near}"` : String((e as Error).message).split("\n")[0] };
  }
}

export function read(fmt: Fmt, text: string, scope: Scope): ReadResult {
  return fmt === "yaml" ? readYaml(text) : fmt === "xml" ? readXml(text, scope) : fmt === "js" ? readJs(text) : readJson(text);
}

/** new text for v; YAML keeps the user's comments and layout, the others are regenerated */
export function update(fmt: Fmt, prev: string, v: unknown, scope: Scope): string {
  return fmt === "yaml" ? patchYaml(prev, v) : render(fmt, v, scope);
}

export function rangeAt(fmt: Fmt, text: string, path: (string | number)[]): [number, number] | null {
  return fmt === "xml" ? xmlRangeOf(text, path) : fmt === "js" ? jsRangeOf(text, path) : yRange(text, path);   // JSON is YAML too
}
export function pathAt(fmt: Fmt, text: string, offset: number): (string | number)[] {
  return fmt === "xml" ? xmlPathAt(text, offset) : fmt === "js" ? jsPathAt(text, offset) : yPath(text, offset);
}
