// XML view of a design, Android-layout style:
//   <page id="main" bg="#000000">
//     <text x="12" y="52" font="kanit500.ttf" size="14" text="&gt; wake up">
//       <when if="band&gt;=4" color="#FF3A37"/>
//     </text>
//   </page>
// Lossless both ways. XML attributes are text, so types come from the engine's own key list (x, y, size…
// are numbers, everything else is a string); a value of another type is listed in types="key:n|s|b|z".
// Own small parser (no DOM), so it runs in tests too and reports the line of an error.
import { isObj } from "./model";

const NUM = new Set(["abi", "x", "y", "w", "h", "size", "radius", "border_w", "border_opa", "bg_opa", "blink_ms",
  "typing_ms", "typing_repeat_ms", "speed", "density", "trail", "ext_click", "timeout_ms", "hidden"]);
const NAME = /^[A-Za-z_][\w.-]*$/;
const isScalar = (v: unknown) => v === null || ["string", "number", "boolean"].includes(typeof v);
const kind = (v: unknown) => (typeof v === "number" ? "n" : typeof v === "string" ? "s" : typeof v === "boolean" ? "b" : "z");

// ------------------------------------------------------------------ writer
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;")   // ">" is fine in an attribute: band>=4 stays readable
  .replace(/\n/g, "&#10;").replace(/\r/g, "&#13;").replace(/\t/g, "&#9;");
const escText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

type Obj = Record<string, unknown>;
function attrsOf(o: Obj, skip: Set<string>): { attrs: [string, string][]; rest: [string, unknown][] } {
  const attrs: [string, string][] = [], rest: [string, unknown][] = [], types: string[] = [];
  for (const [k, v] of Object.entries(o)) {
    if (skip.has(k)) continue;
    if (!isScalar(v) || !NAME.test(k) || k === "types") { rest.push([k, v]); continue; }
    if (kind(v) !== (NUM.has(k) ? "n" : "s")) types.push(`${k}:${kind(v)}`);
    attrs.push([k, v === null ? "" : String(v)]);
  }
  if (types.length) attrs.push(["types", types.join(" ")]);
  return { attrs, rest };
}

function tag(name: string, attrs: [string, string][], pad: string, close: boolean): string {
  const parts = attrs.map(([k, v]) => `${k}="${esc(v)}"`);
  const one = `${pad}<${name}${parts.length ? " " + parts.join(" ") : ""}${close ? "/>" : ">"}`;
  if (one.length <= 110 || parts.length < 2) return one;
  return `${pad}<${name}\n${parts.map((p) => `${pad}    ${p}`).join("\n")}${close ? "/>" : ">"}`;   // Android style: one attribute per line
}

function valueEls(key: string, v: unknown, pad: string): string[] {   // a non-scalar field as an element
  if (Array.isArray(v)) {
    if (v.every(isScalar) && v.every((x) => typeof x === "string" || typeof x === "number")) {
      if (!v.length) return [`${pad}<${key} list=""/>`];
      return [`${pad}<${key}>`, ...v.map((x) => `${pad}  <${typeof x === "number" ? "n" : "s"}>${escText(String(x))}</${typeof x === "number" ? "n" : "s"}>`), `${pad}</${key}>`];
    }
    return [`${pad}<json key="${esc(key)}">${escText(JSON.stringify(v))}</json>`];
  }
  if (isObj(v) && NAME.test(key)) {
    const { attrs, rest } = attrsOf(v, new Set());
    if (!rest.length) return [tag(key, attrs, pad, true)];
    return [tag(key, attrs, pad, false), ...rest.flatMap(([k, x]) => valueEls(k, x, pad + "  ")), `${pad}</${key}>`];
  }
  return [`${pad}<json key="${esc(key)}">${escText(JSON.stringify(v))}</json>`];
}

const jsonLine = (k: string, v: unknown, pad: string) => `${pad}<json key="${esc(k)}">${escText(JSON.stringify(v))}</json>`;

function widgetEls(w: Obj, pad: string): string[] {
  const name = typeof w.type === "string" && NAME.test(w.type) && !["when", "json", "page", "design", "widget"].includes(w.type) ? w.type : "widget";
  const skip = new Set(["children", "when", ...(name === "widget" ? [] : ["type"])]);
  const { attrs, rest } = attrsOf(w, skip);
  const inner: string[] = rest.map(([k, v]) => jsonLine(k, v, pad + "  "));   // a list/map on a widget: kept as JSON
  const when = w.when, kids = w.children;
  const rules = Array.isArray(when) && when.length && when.every(isObj) ? when.map((r) => attrsOf(r, new Set())) : null;
  if (rules && rules.every((a) => !a.rest.length)) for (const a of rules) inner.push(tag("when", a.attrs, pad + "  ", true));
  else if ("when" in w) inner.push(jsonLine("when", when, pad + "  "));
  if (Array.isArray(kids) && kids.length && kids.every(isObj)) for (const c of kids) inner.push(...widgetEls(c, pad + "  "));
  else if ("children" in w) inner.push(jsonLine("children", kids, pad + "  "));
  if (!inner.length) return [tag(name, attrs, pad, true)];
  return [tag(name, attrs, pad, false), ...inner, `${pad}</${name}>`];
}

function pageEls(p: Obj, pad: string): string[] {
  const { attrs, rest } = attrsOf(p, new Set(["widgets"]));
  const inner: string[] = rest.map(([k, v]) => jsonLine(k, v, pad + "  "));
  const ws = p.widgets;
  if (Array.isArray(ws) && ws.every(isObj)) for (const w of ws) inner.push(...widgetEls(w, pad + "  "));
  else inner.push(jsonLine("widgets", p.widgets, pad + "  "));
  if (!inner.length) return [tag("page", attrs, pad, true)];
  return [tag("page", attrs, pad, false), ...inner, `${pad}</page>`];
}

export function toXml(value: unknown, root: "page" | "design"): string {
  const v: Obj = isObj(value) ? value : {};
  if (root === "page") return pageEls(v, "").join("\n") + "\n";
  const { attrs, rest } = attrsOf(v, new Set(["pages"]));
  const inner: string[] = [];
  for (const [k, v] of rest) inner.push(...valueEls(k, v, "  "));
  for (const p of Array.isArray(v.pages) ? v.pages : []) inner.push(...pageEls(isObj(p) ? p : {}, "  "));
  return [tag("design", attrs, "", false), ...inner, "</design>"].join("\n") + "\n";
}

// ------------------------------------------------------------------ parser
type El = { name: string; attrs: [string, string][]; kids: El[]; text: string; start: number; end: number; line: number };
class XmlError extends Error { constructor(msg: string, public pos: number) { super(msg); } }
const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decode(s: string, at: number): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e: string) => {
    if (e[0] === "#") return String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    if (e in ENT) return ENT[e];
    throw new XmlError(`unknown entity ${m}`, at);
  });
}

function parse(src: string): El {
  let i = 0;
  const lineAt = (p: number) => src.slice(0, p).split("\n").length;
  const skipMisc = () => {
    for (;;) {
      while (i < src.length && /\s/.test(src[i])) i++;
      if (src.startsWith("<?", i)) { const e = src.indexOf("?>", i); if (e < 0) throw new XmlError("unclosed <?", i); i = e + 2; continue; }
      if (src.startsWith("<!--", i)) { const e = src.indexOf("-->", i); if (e < 0) throw new XmlError("unclosed comment <!--", i); i = e + 3; continue; }
      return;
    }
  };
  const name = () => { const m = /^[A-Za-z_][\w.:-]*/.exec(src.slice(i)); if (!m) throw new XmlError("expected a tag or attribute name", i); i += m[0].length; return m[0]; };
  const element = (): El => {
    const start = i;
    if (src[i] !== "<") throw new XmlError("expected <", i);
    i++;
    const el: El = { name: name(), attrs: [], kids: [], text: "", start, end: 0, line: lineAt(start) };
    const seen = new Set<string>();
    for (;;) {
      while (/\s/.test(src[i] ?? "")) i++;
      if (src.startsWith("/>", i)) { i += 2; el.end = i; return el; }
      if (src[i] === ">") { i++; break; }
      if (i >= src.length) throw new XmlError(`<${el.name}> is not closed`, start);
      const at = i, k = name();
      if (seen.has(k)) throw new XmlError(`${k} appears twice in <${el.name}>`, at);
      seen.add(k);
      while (/\s/.test(src[i] ?? "")) i++;
      if (src[i] !== "=") throw new XmlError(`${k} needs a value: ${k}="…"`, i);
      i++;
      while (/\s/.test(src[i] ?? "")) i++;
      const q = src[i];
      if (q !== '"' && q !== "'") throw new XmlError(`the value of ${k} needs quotes`, i);
      const e = src.indexOf(q, i + 1);
      if (e < 0) throw new XmlError(`the value of ${k} is not closed`, i);
      const raw = src.slice(i + 1, e);
      if (raw.includes("<")) throw new XmlError(`write < as &lt; in ${k}`, i);
      el.attrs.push([k, decode(raw, i)]);
      i = e + 1;
    }
    for (;;) {   // content
      if (i >= src.length) throw new XmlError(`<${el.name}> has no </${el.name}>`, start);
      if (src.startsWith("<!--", i)) { const e = src.indexOf("-->", i); if (e < 0) throw new XmlError("unclosed comment <!--", i); i = e + 3; continue; }
      if (src.startsWith("</", i)) {
        const at = i; i += 2;
        const n = name();
        if (n !== el.name) throw new XmlError(`expected </${el.name}>, found </${n}>`, at);
        while (/\s/.test(src[i] ?? "")) i++;
        if (src[i] !== ">") throw new XmlError(`</${n}> is not closed`, at);
        i++; el.end = i; return el;
      }
      if (src[i] === "<") { el.kids.push(element()); continue; }
      const e = src.indexOf("<", i), stop = e < 0 ? src.length : e;
      el.text += decode(src.slice(i, stop), i);
      i = stop;
    }
  };
  skipMisc();
  if (i >= src.length) throw new XmlError("empty: start with <page> or <design>", 0);
  const root = element();
  skipMisc();
  if (i < src.length) throw new XmlError("text after the last closing tag", i);
  return root;
}

// ------------------------------------------------------------------ XML -> value
function typed(el: El, into: Obj, skip: Set<string>): Obj {
  const types = new Map<string, string>();
  for (const t of (el.attrs.find(([k]) => k === "types")?.[1] ?? "").split(/\s+/).filter(Boolean)) { const [k, v] = t.split(":"); types.set(k, v); }
  for (const [k, v] of el.attrs) {
    if (k === "types" || skip.has(k)) continue;
    const t = types.get(k) ?? (NUM.has(k) ? "n" : "s");
    if (t === "n") { if (!/^-?\d+(\.\d+)?(e[-+]?\d+)?$/i.test(v.trim())) throw new XmlError(`${k} must be a number, not "${v}"`, el.start); into[k] = Number(v); }
    else if (t === "b") into[k] = v === "true";
    else if (t === "z") into[k] = null;
    else into[k] = v;
  }
  if (el.text.trim() && !["s", "n", "json"].includes(el.name)) throw new XmlError(`text inside <${el.name}>: put it in an attribute, e.g. text="…"`, el.start);
  return into;
}
function jsonEl(el: El, into: Obj) {
  const key = el.attrs.find(([k]) => k === "key")?.[1];
  if (!key) throw new XmlError("<json> needs key=\"…\"", el.start);
  try { into[key] = JSON.parse(el.text); } catch { throw new XmlError(`<json key="${key}"> is not valid JSON`, el.start); }
}
function valueOf(el: El): unknown {
  if (el.attrs.some(([k]) => k === "list")) return [];
  if (el.kids.length && el.kids.every((k) => k.name === "s" || k.name === "n")) {
    return el.kids.map((k) => { if (k.name === "s") return k.text; const n = Number(k.text.trim()); if (Number.isNaN(n)) throw new XmlError(`<n> must hold a number`, k.start); return n; });
  }
  const o = typed(el, {}, new Set());
  for (const k of el.kids) { if (k.name === "json") jsonEl(k, o); else o[k.name] = valueOf(k); }
  return o;
}
function widgetOf(el: El): Obj {
  const w: Obj = el.name === "widget" ? {} : { type: el.name };
  typed(el, w, new Set());
  const when: unknown[] = [], children: unknown[] = [];
  for (const k of el.kids) {
    if (k.name === "when") { if (!when.length) w.when = when; when.push(typed(k, {}, new Set())); }
    else if (k.name === "json") jsonEl(k, w);
    else if (["page", "design", "s", "n"].includes(k.name)) throw new XmlError(`<${k.name}> cannot be inside <${el.name}>`, k.start);
    else { if (!children.length) w.children = children; children.push(widgetOf(k)); }
  }
  return w;
}
function pageOf(el: El): Obj {
  if (el.name !== "page") throw new XmlError(`expected <page>, found <${el.name}>`, el.start);
  const p = typed(el, {}, new Set());
  const widgets: unknown[] = [];
  p.widgets = widgets;
  for (const k of el.kids) {
    if (k.name === "json") jsonEl(k, p);
    else if (k.name === "when") throw new XmlError("<when> belongs inside a widget", k.start);
    else widgets.push(widgetOf(k));
  }
  return p;
}

export type XmlResult = { ok: true; value: unknown } | { ok: false; error: string; line: number };

export function readXml(text: string, root: "page" | "design"): XmlResult {
  try {
    const el = parse(text);
    if (root === "page") return { ok: true, value: pageOf(el) };
    if (el.name !== "design") throw new XmlError(`the whole design starts with <design>, found <${el.name}>`, el.start);
    const d = typed(el, {}, new Set());
    const pages: unknown[] = [];
    for (const k of el.kids) {
      if (k.name === "page") { if (!pages.length) d.pages = pages; pages.push(pageOf(k)); }   // pages keep their place among the keys
      else if (k.name === "json") jsonEl(k, d);
      else d[k.name] = valueOf(k);
    }
    if (!("pages" in d)) d.pages = pages;
    return { ok: true, value: d };
  } catch (e) {
    const pos = e instanceof XmlError ? e.pos : 0;
    return { ok: false, error: (e as Error).message, line: text.slice(0, pos).split("\n").length };
  }
}

// ------------------------------------------------------------------ text <-> path (["widgets", i, "children", j] / ["pages", p, …])
const isWidgetEl = (e: El) => !["when", "json", "s", "n"].includes(e.name);
function walkTo(text: string, path: (string | number)[]): El | null {
  let el: El;
  try { el = parse(text); } catch { return null; }
  let k = 0;
  if (path[0] === "pages") { const p = el.kids.filter((x) => x.name === "page")[path[1] as number]; if (!p) return null; el = p; k = 2; }
  if (path[k] !== "widgets") return path.length === k ? el : null;
  let list = el.kids.filter(isWidgetEl), cur: El | null = null;
  for (k += 1; k < path.length; k += 2) {
    cur = list[path[k] as number] ?? null;
    if (!cur) return null;
    if (path[k + 1] !== "children") break;
    list = cur.kids.filter(isWidgetEl);
  }
  return cur;
}
export function xmlRangeOf(text: string, path: (string | number)[]): [number, number] | null {
  const el = walkTo(text, path);
  return el ? [el.start, el.end] : null;
}
export function xmlPathAt(text: string, offset: number): (string | number)[] {
  let root: El;
  try { root = parse(text); } catch { return []; }
  const out: (string | number)[] = [];
  let el = root;
  if (root.name === "design") {
    const pages = root.kids.filter((x) => x.name === "page");
    const p = pages.findIndex((x) => offset >= x.start && offset <= x.end);
    if (p < 0) return out;
    out.push("pages", p); el = pages[p];
  }
  let list = el.kids.filter(isWidgetEl), key: "widgets" | "children" = "widgets";
  for (;;) {
    const i = list.findIndex((x) => offset >= x.start && offset <= x.end);
    if (i < 0) return out;
    out.push(key, i);
    list = list[i].kids.filter(isWidgetEl); key = "children";
  }
}
