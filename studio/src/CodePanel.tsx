// The code view beside the canvas: one design, four ways to write it (YAML, XML, JSON, JS), in a real editor
// (CodeMirror). Two-way: type here and the canvas follows once the text is valid; drag or use the inspector
// and the text follows (YAML keeps your comments). Problems are marked in the gutter: syntax errors, and the
// compiler's checks (lib/validate.ts: what the board will refuse or ignore). Clicking a widget on the canvas
// shows its lines; putting the cursor in a widget's lines selects it on the canvas.
import { useEffect, useRef, useState } from "react";
import { Annotation, Compartment, EditorState, StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, drawSelection, type DecorationSet } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, HighlightStyle, indentOnInput, syntaxHighlighting } from "@codemirror/language";
import { lintGutter, setDiagnostics, type Diagnostic } from "@codemirror/lint";
import { autocompletion, closeBrackets, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { yaml } from "@codemirror/lang-yaml";
import { xml } from "@codemirror/lang-xml";
import { json } from "@codemirror/lang-json";
import { javascript } from "@codemirror/lang-javascript";
import { tags as t } from "@lezer/highlight";
import { render, read, update, rangeAt, pathAt, FORMATS, type Fmt } from "./lib/formats";
import type { Problem } from "./lib/validate";

type YPath = (string | number)[];

// ------------------------------------------------------------------ editor look (the Studio's dark theme)
const theme = EditorView.theme({
  "&": { height: "100%", fontSize: "12px", backgroundColor: "transparent", color: "var(--color-ink, #e8ecef)" },
  ".cm-scroller": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", lineHeight: "18px", overflow: "auto" },
  ".cm-content": { caretColor: "var(--color-ok, #3bccff)", padding: "8px 0" },
  ".cm-gutters": { backgroundColor: "transparent", color: "var(--color-faint, #66727a)", border: "none", borderRight: "1px solid var(--color-line, #2a3238)" },
  ".cm-activeLine": { backgroundColor: "rgb(255 255 255 / 0.03)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--color-ink, #e8ecef)" },
  ".cm-selwidget": { backgroundColor: "rgb(255 255 255 / 0.06)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: "rgb(59 204 255 / 0.25) !important" },
  ".cm-cursor": { borderLeftColor: "var(--color-ok, #3bccff)" },
  ".cm-tooltip": { backgroundColor: "#151a1e", border: "1px solid #2a3238", color: "#e8ecef" },
  ".cm-tooltip-autocomplete ul li[aria-selected]": { backgroundColor: "#24414a", color: "#fff" },
  ".cm-diagnostic": { fontFamily: "system-ui, sans-serif", fontSize: "12px" },
  ".cm-panels": { backgroundColor: "#151a1e", color: "#e8ecef" },
  ".cm-searchMatch": { backgroundColor: "rgb(255 210 80 / 0.25)" },
}, { dark: true });
const colors = HighlightStyle.define([
  { tag: [t.propertyName, t.attributeName], color: "#8fd3ff" },
  { tag: [t.string, t.special(t.string)], color: "#b5e08a" },
  { tag: [t.number, t.bool, t.null], color: "#ffb86b" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "#6b7a84", fontStyle: "italic" },
  { tag: [t.tagName, t.typeName], color: "#d7a6ff" },
  { tag: [t.keyword, t.definitionKeyword, t.moduleKeyword], color: "#ff8fb1" },
  { tag: [t.punctuation, t.separator, t.bracket, t.angleBracket], color: "#8a979f" },
]);
const LANG: Record<Fmt, () => Extension> = { yaml: () => yaml(), xml: () => xml(), json: () => json(), js: () => javascript() };

// what the board knows: offered while typing
const WORDS: { label: string; type: string; info: string }[] = [
  ...["type", "id", "x", "y", "w", "h", "align", "text", "font", "size", "text_align", "color", "bg", "bg_opa", "radius", "border_w", "border_color",
    "border_opa", "pressed_bg", "src", "on_click", "ext_click", "hidden", "blink_ms", "typing_ms", "typing_repeat_ms", "chars", "speed", "density",
    "trail", "when", "children", "if", "widgets", "pages", "title", "show_on", "timeout_ms", "palette", "bands"].map((k) => ({ label: k, type: "property", info: "a key the board reads" })),
  ...["box", "text", "image", "rain"].map((k) => ({ label: k, type: "type", info: "widget type" })),
  ...["top-left", "top-mid", "top-right", "left-mid", "center", "right-mid", "bottom-left", "bottom-mid", "bottom-right"].map((k) => ({ label: k, type: "enum", info: "align" })),
  ...["band", "band1", "band2", "band3", "band4", "band5"].map((k) => ({ label: k, type: "constant", info: "colour that follows PM2.5 (band) or one band's colour" })),
  ...["settings", "home", "page:"].map((k) => ({ label: k, type: "enum", info: "on_click" })),
  ...["band>=4", "pm25>=75", "wifi==0", "nodata", "hour>=20", "temp>=35"].map((k) => ({ label: k, type: "keyword", info: "a condition for when/if" })),
  ...["{pm25}", "{pm10}", "{temp}", "{temp.1}", "{hum}", "{band_th}", "{band_en}", "{clock}", "{time}", "{countdown}", "{device}", "{ip}", "{rssi}", "{version}"].map((k) => ({ label: k, type: "variable", info: "a value the board fills in" })),
];

// the selected widget's lines
const setHl = StateEffect.define<[number, number] | null>();
const hlField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) if (e.is(setHl)) {
      if (!e.value) { deco = Decoration.none; continue; }
      const doc = tr.state.doc, [a, b] = e.value, lines = [];
      const first = doc.lineAt(Math.min(a, doc.length)).number, last = doc.lineAt(Math.min(Math.max(a, b - 1), doc.length)).number;
      for (let l = first; l <= last; l++) lines.push(Decoration.line({ class: "cm-selwidget" }).range(doc.line(l).from));
      deco = Decoration.set(lines);
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});
const External = Annotation.define<boolean>();   // a change that came from the canvas, not from typing

/** the nearest range for a path: the node itself, else its parent, … */
function rangeNear(fmt: Fmt, text: string, path: YPath): [number, number] | null {
  for (let n = path.length; n >= 0; n--) { const r = rangeAt(fmt, text, path.slice(0, n)); if (r) return r; }
  return null;
}

type Status = { syntax: string | null; errors: number; warnings: number; first: { msg: string; at: number; line: number } | null };

type Verdict = { state: "busy" | "ok" | "bad" | "stale"; msg: string; lines: string[] };

export default function CodePanel({ value, scopeKey, scope, onScope, onApply, check, selPath, onCursorPath, fonts, verify, full }: {
  value: unknown;
  scopeKey: string;                         // a new key starts from fresh text (other page, other design)
  scope: "page" | "design";
  onScope: (s: "page" | "design") => void;
  onApply: (v: unknown) => string | null;   // returns why the value cannot be used, or null
  check: (v: unknown) => Problem[];         // the compiler's checks for a value
  selPath: YPath | null;                    // the selected widget, as a path in this text
  onCursorPath: (p: YPath) => void;
  fonts: string[];                          // offered while typing
  verify: (v: unknown) => Promise<{ ok: boolean; lines: string[] }>;   // pack + the board's acceptance test
  full: boolean;                            // the code view alone (no canvas beside it)
}) {
  const [fmt, setFmtRaw] = useState<Fmt>(() => FORMATS.find((f) => f.id === localStorage.getItem("nc28.code.fmt"))?.id ?? "xml");   // XML unless you picked another
  const setFmt = (f: Fmt) => { setFmtRaw(f); localStorage.setItem("nc28.code.fmt", f); };
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [status, setStatus] = useState<Status>({ syntax: null, errors: 0, warnings: 0, first: null });
  const [copied, setCopied] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const lang = useRef(new Compartment());
  const last = useRef(JSON.stringify(value));   // the value the text stands for right now
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = useRef({ fmt, scope, onApply, check, onCursorPath, fonts, compile: () => {} });   // the latest props, for editor callbacks
  live.current = { fmt, scope, onApply, check, onCursorPath, fonts, compile: () => { compile(); } };

  /** parse + check the text: diagnostics in the editor; apply the value when it parses */
  const analyse = (text: string, apply: boolean) => {
    const v = view.current;
    if (!v) return;
    const { fmt: f, scope: s } = live.current;
    const r = read(f, text, s);
    const diags: Diagnostic[] = [];
    if (!r.ok) {
      const line = v.state.doc.line(Math.min(Math.max(1, r.line), v.state.doc.lines));
      diags.push({ from: line.from, to: Math.max(line.from, line.to), severity: "error", message: r.error });
      v.dispatch(setDiagnostics(v.state, diags));
      setStatus({ syntax: `line ${r.line}: ${r.error}`, errors: 1, warnings: 0, first: { msg: r.error, at: line.from, line: r.line } });
      return;
    }
    let refused: string | null = null;
    if (apply) {
      refused = live.current.onApply(r.value);
      if (!refused) last.current = JSON.stringify(r.value);
    }
    for (const p of live.current.check(r.value)) {
      const at = rangeNear(f, text, p.path) ?? [0, 0];
      diags.push({ from: at[0], to: Math.max(at[0], Math.min(at[1], text.length)), severity: p.severity, message: p.message });
    }
    v.dispatch(setDiagnostics(v.state, diags));
    const e = diags.filter((d) => d.severity === "error").length, w = diags.length - e;
    const firstD = diags.find((d) => d.severity === "error") ?? diags[0];
    setStatus({ syntax: refused, errors: e + (refused ? 1 : 0), warnings: w,
      first: refused ? { msg: refused, at: 0, line: 1 } : firstD ? { msg: firstD.message, at: firstD.from, line: v.state.doc.lineAt(firstD.from).number } : null });
  };

  // one editor for the life of the panel
  useEffect(() => {
    const complete = (ctx: CompletionContext): CompletionResult | null => {
      const word = ctx.matchBefore(/[\w{.$:>=-]+/);
      if (!word || (word.from === word.to && !ctx.explicit)) return null;
      const fontsNow = live.current.fonts.map((f) => ({ label: f, type: "text", info: "font in the assets" }));
      return { from: word.from, options: [...WORDS, ...fontsNow], validFor: /^[\w{.$:>=-]*$/ };
    };
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: render(fmt, value, scope),
        extensions: [
          lineNumbers(), highlightActiveLineGutter(), highlightActiveLine(), drawSelection(), history(), indentOnInput(), bracketMatching(),
          closeBrackets(), highlightSelectionMatches(), search({ top: true }), lintGutter(), autocompletion({ override: [complete] }),
          keymap.of([{ key: "Mod-Enter", run: () => { live.current.compile(); return true; } }, { key: "Mod-s", preventDefault: true, run: () => { live.current.compile(); return true; } },
            ...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
          lang.current.of(LANG[fmt]()), syntaxHighlighting(colors), theme, hlField, EditorState.tabSize.of(2),
          EditorView.updateListener.of((u) => {
            if (u.docChanged && !u.transactions.some((tr) => tr.annotation(External))) {
              setVerdict((vd) => (vd && vd.state !== "busy" ? { ...vd, state: "stale" } : vd));
              if (timer.current) clearTimeout(timer.current);
              timer.current = setTimeout(() => analyse(u.state.doc.toString(), true), 300);
            }
            if (u.selectionSet && u.view.hasFocus && u.transactions.some((tr) => tr.isUserEvent("select") || tr.isUserEvent("input")))
              live.current.onCursorPath(pathAt(live.current.fmt, u.state.doc.toString(), u.state.selection.main.head));
          }),
        ],
      }),
    });
    view.current = v;
    analyse(v.state.doc.toString(), false);
    return () => { if (timer.current) clearTimeout(timer.current); v.destroy(); view.current = null; };
  }, []);

  /** put new text in, changing only the part that differs (keeps the cursor and the scroll) */
  const setText = (next: string, fresh: boolean) => {
    const v = view.current;
    if (!v) return;
    const cur = v.state.doc.toString();
    if (cur === next) return;
    let a = 0, b = 0;
    if (!fresh) {
      while (a < cur.length && a < next.length && cur[a] === next[a]) a++;
      while (b < cur.length - a && b < next.length - a && cur[cur.length - 1 - b] === next[next.length - 1 - b]) b++;
    }
    v.dispatch({ changes: { from: a, to: cur.length - b, insert: next.slice(a, next.length - b) }, annotations: External.of(true) });
  };

  // another page, scope, design or format: fresh text and the right language
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    v.dispatch({ effects: lang.current.reconfigure(LANG[fmt]()) });
    setText(render(fmt, value, scope), true);
    last.current = JSON.stringify(value);
    analyse(v.state.doc.toString(), false);
  }, [scopeKey, fmt]);

  // the canvas or the inspector changed the value: update the text in place
  const json = JSON.stringify(value);
  useEffect(() => {
    const v = view.current;
    if (!v || json === last.current) return;
    last.current = json;
    setText(update(fmt, v.state.doc.toString(), value, scope), false);
    analyse(v.state.doc.toString(), false);
  }, [json]);

  // the selected widget: highlight its lines; scroll to them unless you are typing here
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const r = selPath ? rangeAt(fmt, v.state.doc.toString(), selPath) : null;
    v.dispatch({ effects: [setHl.of(r), ...(r && !v.hasFocus ? [EditorView.scrollIntoView(r[0], { y: "start", yMargin: 48 })] : [])] });
  }, [selPath?.join("/"), json, fmt]);

  /** Compile: read the code now, check it, put it on the canvas, then run the board's own acceptance test */
  const compile = async () => {
    const v = view.current;
    if (!v || verdict?.state === "busy") return;
    if (timer.current) clearTimeout(timer.current);
    const text = v.state.doc.toString();
    analyse(text, true);
    const r = read(fmt, text, scope);
    if (!r.ok) { setVerdict({ state: "bad", msg: `Not compiled: line ${r.line}: ${r.error}`, lines: [] }); return; }
    const problems = check(r.value), errors = problems.filter((p) => p.severity === "error").length;
    if (errors) { setVerdict({ state: "bad", msg: `Not compiled: ${errors} error${errors > 1 ? "s" : ""} (marked in the gutter)`, lines: problems.filter((p) => p.severity === "error").map((p) => p.message) }); return; }
    setVerdict({ state: "busy", msg: "Compiling and running the board's checks…", lines: [] });
    const res = await verify(r.value);
    const warn = problems.length ? ` · ${problems.length} warning${problems.length > 1 ? "s" : ""}` : "";
    setVerdict(res.ok
      ? { state: "ok", msg: `Compiled ✓ ${res.lines[0]} · the board's checks pass${warn}`, lines: res.lines }
      : { state: "bad", msg: `The board would refuse it: ${res.lines[res.lines.length - 1]}`, lines: res.lines });
  };
  const reset = () => {
    const v = view.current;
    if (!v) return;
    if (timer.current) clearTimeout(timer.current);
    setText(render(fmt, value, scope), true);
    last.current = JSON.stringify(value);
    analyse(v.state.doc.toString(), false);
    setVerdict(null);
  };
  const jump = (at: number) => { const v = view.current; if (!v) return; v.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "center" }) }); v.focus(); };
  const clean = !status.errors && !status.warnings;
  return <section className={`flex min-h-0 flex-col border-l border-line bg-panel ${full ? "min-w-0 flex-1" : "w-[44%] min-w-[340px] max-w-[640px]"}`} aria-label="code">
    <div className="flex items-center gap-2 border-b border-line px-3 py-2">
      <div className="inline-flex rounded-md border border-line p-0.5" role="group" aria-label="format">
        {FORMATS.map((f) => <button key={f.id} onClick={() => setFmt(f.id)} aria-pressed={fmt === f.id}
          className={`h-6 rounded px-2 font-medium ${fmt === f.id ? "bg-raise text-ok" : "text-mute hover:text-ink"}`}>{f.label}</button>)}
      </div>
      <div className="inline-flex rounded-md border border-line p-0.5">
        {(["page", "design"] as const).map((s) => <button key={s} onClick={() => onScope(s)}
          className={`h-6 rounded px-2 ${scope === s ? "bg-raise text-ink" : "text-mute hover:text-ink"}`}>{s === "page" ? "This page" : "Whole design"}</button>)}
      </div>
      <button className="h-6 rounded px-2 text-mute hover:bg-raise hover:text-ink" onClick={reset} title="Put the code back to what the canvas shows (drops edits that were not applied)">Reset</button>
      <button onClick={compile} disabled={verdict?.state === "busy"} title="Compile: read the code, check it, put it on the canvas and run the board's own checks (Ctrl/⌘ Enter)"
        className="ml-auto inline-flex h-7 items-center gap-1.5 rounded-md border border-transparent bg-ok px-2.5 font-medium text-well hover:brightness-110 disabled:opacity-60">
        <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden><path d="M8 5.5v13l10-6.5z" /></svg>{verdict?.state === "busy" ? "Compiling…" : "Compile"}</button>
      <button className="h-6 rounded px-2 text-mute hover:bg-raise hover:text-ink" title="Copy the code"
        onClick={() => { navigator.clipboard.writeText(view.current?.state.doc.toString() ?? "").then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); }); }}>{copied ? "Copied" : "Copy"}</button>
    </div>
    <div ref={host} className="min-h-0 flex-1" aria-label="design as code" />
    {verdict && <div role="status" className={`border-t border-line px-3 py-1.5 text-[12px] ${verdict.state === "ok" ? "bg-ok/10 text-ok" : verdict.state === "bad" ? "bg-bad/10 text-bad" : "text-mute"}`}>
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate" title={[verdict.msg, ...verdict.lines].join("\n")}>{verdict.state === "stale" ? `${verdict.msg} (edited since: Compile again)` : verdict.msg}</span>
        <button className="shrink-0 text-faint hover:text-ink" onClick={() => setVerdict(null)} aria-label="close">✕</button>
      </div>
      {verdict.state !== "busy" && verdict.lines.length > 1 && <div className="mt-0.5 truncate font-mono text-[11px] opacity-80">{verdict.lines.slice(1).join(" · ")}</div>}
    </div>}
    <div className="flex items-center gap-2 border-t border-line px-3 py-1.5 text-[11.5px]" aria-label="problems">
      {clean ? <span className="text-faint">✓ No problems. In sync with the canvas{fmt === "yaml" ? "; your comments stay while you work" : fmt === "js" ? "; data only, never run" : ""}.</span>
        : <>
          <span className={status.errors ? "shrink-0 text-bad" : "shrink-0 text-[#e3b341]"}>{status.errors ? `${status.errors} error${status.errors > 1 ? "s" : ""}` : ""}{status.errors && status.warnings ? " · " : ""}{status.warnings ? `${status.warnings} warning${status.warnings > 1 ? "s" : ""}` : ""}</span>
          {status.first && <button className="min-w-0 truncate text-left text-mute hover:text-ink" title={status.first.msg} onClick={() => jump(status.first!.at)}>line {status.first.line}: {status.first.msg}</button>}
          {status.syntax && <span className="shrink-0 text-faint">(canvas keeps the last good version)</span>}
        </>}
    </div>
  </section>;
}
