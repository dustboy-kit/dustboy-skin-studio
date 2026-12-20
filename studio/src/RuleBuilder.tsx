// "when" rules as rows instead of a JSON box: if [subject] [op] [value] then change [property] to [value].
// Only what the engine understands can be picked, so a rule cannot have a typo. "JSON" shows the raw list
// for anything unusual; keys the builder does not know are kept as they are.
import { useEffect, useState } from "react";
import { FLAGS, SUBJECTS, OPS, WIFI_VALUES, BLE_VALUES, PEER_VALUES, PIN_VALUES, PROPS, parseCond, formatCond, defaultCond, holdsNow, type Cond, type Subject, type Op, type SimLike } from "./lib/rules";
import { field, Num, Txt, ColorField, BAND_NAMES, I, Icon } from "./ui";

import type { Rule, Widget, Design } from "./lib/model";
const KNOWN = new Set(["if", ...PROPS.map((p) => p.id)]);
const small = "h-7 rounded-md border border-line bg-well px-1.5 text-ink hover:border-line-strong focus:border-ok focus:outline-none";

export default function RuleBuilder({ when, onChange, widget, design, sim }: {
  when: unknown;
  onChange: (v: Rule[] | undefined) => void;
  widget: Widget;
  design: Design;
  sim: SimLike;
}) {
  const rules: Rule[] = Array.isArray(when) ? when : [];
  const [raw, setRaw] = useState(false);
  const [rawText, setRawText] = useState("");
  const [rawErr, setRawErr] = useState("");
  const whenJson = JSON.stringify(when ?? null);
  useEffect(() => { if (!rawErr) setRawText(rules.length ? JSON.stringify(rules, null, 1) : ""); }, [whenJson, raw]);

  const limits: number[] = design.bands?.limits ?? [15, 25, 37.5, 75];
  const put = (next: Rule[]) => onChange(next.length ? next : undefined);
  const setRule = (i: number, r: Rule) => put(rules.map((x, k) => (k === i ? r : x)));
  const setCond = (i: number, c: Cond) => setRule(i, { ...rules[i], if: formatCond(c) });
  const setProp = (i: number, k: string, v: unknown) => { const r = { ...rules[i] }; if (v === undefined) delete r[k]; else r[k] = v; setRule(i, r); };
  const defaultFor = (k: string): unknown => ({ color: "#CD0000", bg: "band", border_color: "#FFFFFF", text: widget.text ?? "", hidden: 1, blink_ms: 500,
    x: widget.x ?? 0, y: widget.y ?? 0, w: widget.w ?? 100, h: widget.h ?? 40, border_w: 2 } as Record<string, unknown>)[k];

  if (raw) return <div className="space-y-1">
    <textarea className={`${field} h-24 py-1 font-mono text-[11.5px] ${rawErr ? "border-bad" : ""}`} value={rawText} placeholder='[{"if":"band>=4","color":"#CD0000"}]'
      onChange={(e) => { setRawText(e.target.value); try { const v = e.target.value.trim() ? JSON.parse(e.target.value) : undefined; if (v !== undefined && !Array.isArray(v)) throw new Error("must be a list"); setRawErr(""); onChange(v); } catch (er) { setRawErr((er as Error).message); } }} />
    <div className="flex items-center justify-between text-[11.5px]">
      <span className={rawErr ? "text-bad" : "text-faint"}>{rawErr || "The rules as JSON."}</span>
      <button className="text-mute hover:text-ink" onClick={() => { setRaw(false); setRawErr(""); }}>Rules</button>
    </div>
  </div>;

  return <div className="space-y-2">
    {rules.map((r, i) => {
      const c = parseCond(r.if);
      const on = c ? holdsNow(c, sim, limits) : false;
      const props = PROPS.filter((p) => p.id in r);
      const other = Object.keys(r).filter((k) => !KNOWN.has(k));
      return <div key={i} className="space-y-1.5 rounded-md border border-line bg-ground/40 p-2">
        <div className="flex items-center gap-1">
          <span className={`size-2 shrink-0 rounded-full ${on ? "bg-ok" : "bg-line-strong"}`} title={on ? "true in the preview now" : "not true in the preview now"} />
          <span className="text-mute">if</span>
          {c ? <>
            <select aria-label="when" className={`${small} min-w-0 flex-1`} value={c.subj} onChange={(e) => setCond(i, defaultCond(e.target.value as Subject))}>
              {SUBJECTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>
            {!FLAGS.has(c.subj) && <select aria-label="compare" className={`${small} w-11`} value={c.op} onChange={(e) => setCond(i, { ...c, op: e.target.value as Op })}>
              {OPS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>}
          </> : <input aria-label="condition" className={`${small} min-w-0 flex-1 font-mono`} value={r.if ?? ""} onChange={(e) => setProp(i, "if", e.target.value)} title="not a condition the board knows: band, pm25, pm10, temp, hum, hour, wifi, nodata" />}
          <button className="shrink-0 rounded p-1 text-mute hover:bg-raise hover:text-bad" title="Remove this rule" onClick={() => put(rules.filter((_, k) => k !== i))}><Icon d={I.trash} className="size-3.5" /></button>
        </div>
        {c && c.subj !== "nodata" && c.subj !== "pin_nodata" && <div className="pl-[22px]">
          {c.subj === "band" ? <select aria-label="band" className={`${small} w-full`} value={c.val} onChange={(e) => setCond(i, { ...c, val: +e.target.value })}>
            {c.val === 0 && <option value={0}>0 · no reading</option>}
            {BAND_NAMES.map((n, k) => <option key={k} value={k + 1}>{k + 1} · {n}</option>)}</select>
          : c.subj === "wifi" ? <select aria-label="wifi" className={`${small} w-full`} value={c.val} onChange={(e) => setCond(i, { ...c, val: +e.target.value })}>
            {WIFI_VALUES.map((w) => <option key={w.v} value={w.v}>{w.label}</option>)}</select>
          : c.subj === "peer" ? <select aria-label="peer" className={`${small} w-full`} value={c.val} onChange={(e) => setCond(i, { ...c, val: +e.target.value })}>
            {PEER_VALUES.map((w) => <option key={w.v} value={w.v}>{w.label}</option>)}</select>
          : c.subj === "pin" ? <select aria-label="pin" className={`${small} w-full`} value={c.val} onChange={(e) => setCond(i, { ...c, val: +e.target.value })}>
            {PIN_VALUES.map((w) => <option key={w.v} value={w.v}>{w.label}</option>)}</select>
          : c.subj === "ble" ? <select aria-label="ble" className={`${small} w-full`} value={c.val} onChange={(e) => setCond(i, { ...c, val: +e.target.value })}>
            {BLE_VALUES.map((w) => <option key={w.v} value={w.v}>{w.label}</option>)}</select>
          : <Num v={c.val} on={(n) => setCond(i, { ...c, val: n ?? 0 })} />}
        </div>}
        {!c && <p className="pl-[22px] text-[11px] text-bad">The board does not know this condition; this rule never applies.</p>}
        {props.map((p) => <div key={p.id} className="grid grid-cols-[10px_56px_1fr_auto] items-center gap-1">
          <span className="text-faint">→</span>
          <span className="truncate text-mute">{p.label}</span>
          {p.kind === "color" ? <ColorField v={r[p.id]} on={(v) => setProp(i, p.id, v)} ph="#RRGGBB, band" design={design} pm25={sim.pm25} />
            : p.kind === "number" ? <Num v={r[p.id]} on={(v) => setProp(i, p.id, v)} step={p.id === "blink_ms" ? 50 : 1} />
            : p.kind === "flag" ? <select className={`${small} w-full`} value={r[p.id] ? 1 : 0} onChange={(e) => setProp(i, p.id, +e.target.value)}><option value={1}>hidden</option><option value={0}>shown</option></select>
            : <Txt v={r[p.id]} on={(v) => setProp(i, p.id, v ?? "")} />}
          <button className="rounded p-1 text-mute hover:bg-raise hover:text-bad" title="Remove this change" onClick={() => setProp(i, p.id, undefined)}><Icon d={I.trash} className="size-3" /></button>
        </div>)}
        {other.map((k) => <p key={k} className="truncate pl-[22px] font-mono text-[11px] text-faint" title="edit it in JSON or YAML">{k}: {JSON.stringify(r[k])}</p>)}
        <select aria-label="add a change" className={`${small} ml-[22px] w-[calc(100%-22px)] text-mute`} value="" onChange={(e) => { if (e.target.value) setProp(i, e.target.value, defaultFor(e.target.value)); }}>
          <option value="">+ change…</option>
          {PROPS.filter((p) => !(p.id in r)).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
      </div>;
    })}
    <div className="flex items-center justify-between">
      <button className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-raise px-2 text-ink hover:border-line-strong"
        onClick={() => put([...rules, { if: formatCond(defaultCond("band")), color: "#CD0000" }])}><Icon d={I.plus} className="size-3.5" />Rule</button>
      <button className="text-[11.5px] text-mute hover:text-ink" onClick={() => setRaw(true)}>JSON</button>
    </div>
    {!rules.length && <p className="text-[11.5px] text-faint">A rule changes this widget while its condition is true: colour, text, hide, blink, position. A later rule wins.</p>}
  </div>;
}
