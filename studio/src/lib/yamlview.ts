// YAML view of a design: the same data as design.json, written the way ESPHome users write YAML.
// Two-way: the canvas/inspector change the design -> patchYaml() updates the text in place (comments and
// layout the user typed survive); the user types YAML -> readYaml() gives the design back, or an error with
// its line. The board never sees YAML: Build still packs design.json.
import { isMap, isNode, isScalar, isSeq, parseDocument, stringify, type Document } from "yaml";
import { isObj } from "./model";

const OPTS = { indent: 2, lineWidth: 0, minContentWidth: 0 } as const;

export function toYaml(value: unknown): string {
  return stringify(value, OPTS);
}

export type YamlResult = { ok: true; value: unknown } | { ok: false; error: string; line: number };

// "color: #00FF41" is a comment in YAML, so the value silently becomes empty: catch it with a clear message.
const BARE_HASH = /^\s*(?:-\s+)?[A-Za-z_][\w-]*:\s+#[0-9A-Fa-f]{3,8}\b/;

export function readYaml(text: string): YamlResult {
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++)
    if (BARE_HASH.test(lines[i])) return { ok: false, line: i + 1, error: `colours need quotes: ${lines[i].trim().replace(/:\s+(#\S+)/, ': "$1"')}` };
  const doc = parseDocument(text, { prettyErrors: true });
  const e = doc.errors[0];
  if (e) return { ok: false, line: e.linePos?.[0]?.line ?? 1, error: e.message.split("\n")[0].replace(/ at line \d+, column \d+:?$/, "") };
  return { ok: true, value: doc.toJS() };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** apply the difference a -> b to the document at path, touching only what changed */
function patch(doc: Document, path: (string | number)[], a: unknown, b: unknown) {
  if (same(a, b)) return;
  if (isObj(a) && isObj(b)) {
    for (const k of Object.keys(a)) if (!(k in b)) doc.deleteIn([...path, k]);
    for (const k of Object.keys(b)) {
      if (k in a) patch(doc, [...path, k], a[k], b[k]);
      else doc.setIn([...path, k], b[k]);
    }
    return;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const n = Math.min(a.length, b.length);
    // an item added or removed in the middle: replace the list (comments inside it are lost)
    if (a.length !== b.length && !same(a.slice(0, n), b.slice(0, n))) { doc.setIn(path, b); return; }
    for (let i = 0; i < n; i++) patch(doc, [...path, i], a[i], b[i]);
    for (let i = a.length - 1; i >= b.length; i--) doc.deleteIn([...path, i]);
    for (let i = a.length; i < b.length; i++) doc.addIn(path, b[i]);
    return;
  }
  if (path.length === 0) { doc.setIn([], doc.createNode(b)); return; }
  doc.setIn(path, b);
}

/** the text for `next`, keeping what the user typed (comments, order) where the value did not change */
export function patchYaml(prevText: string, next: unknown): string {
  const doc = parseDocument(prevText);
  if (doc.errors.length || doc.contents == null) return toYaml(next);
  patch(doc, [], doc.toJS(), next);
  return doc.toString(OPTS);
}

// ------------------------------------------------------------------ text <-> path
type Range = [number, number];

/** character range of the node at path ([] = the whole document), or null */
export function rangeOf(text: string, path: (string | number)[]): Range | null {
  const doc = parseDocument(text);
  const node: unknown = path.length ? doc.getIn(path, true) : doc.contents;
  return isNode(node) && node.range ? [node.range[0], node.range[1]] : null;
}

/** the deepest path whose node contains the character offset */
export function pathAt(text: string, offset: number): (string | number)[] {
  const doc = parseDocument(text);
  const out: (string | number)[] = [];
  const span = (n: unknown): [number, number] | null => (isNode(n) && n.range ? [n.range[0], n.range[2]] : null);   // [start, end incl. trailing comment]
  let node: unknown = doc.contents;
  for (;;) {
    if (isMap(node)) {
      const pair = node.items.find((p) => {
        const k = span(p.key), v = span(p.value);
        const start = k ? k[0] : v?.[0], end = v ? v[1] : k?.[1];
        return start != null && end != null && offset >= start && offset <= end;
      });
      if (!pair) return out;
      out.push(isScalar(pair.key) ? String(pair.key.value) : String(pair.key));
      node = pair.value;
    } else if (isSeq(node)) {
      const i = node.items.findIndex((it) => { const sp = span(it); return !!sp && offset >= sp[0] && offset <= sp[1]; });
      if (i < 0) return out;
      out.push(i);
      node = node.items[i];
    } else return out;
  }
}

/** line number (1-based) of a character offset */
export const lineOf = (text: string, offset: number) => text.slice(0, offset).split("\n").length;
