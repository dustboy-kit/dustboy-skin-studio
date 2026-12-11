// The right panel: the selected widget's properties (or the page's), band colours, the palette, and the
// simulated sensor values.
import type { Design } from "./lib/model";
import FusionPanel from "./FusionPanel";
import { PIN_DEFAULT } from "./lib/pinSim";
import { KIND } from "./lib/skinfile";
import { getW } from "./lib/designTree";
import { I, Icon, field, Row, Num, BAND_DEFAULT, BAND_NAMES, ColorField, Txt, Btn, Section } from "./ui";
import RuleBuilder from "./RuleBuilder";
import type { Studio } from "./useStudio";

function WidgetProps({ s, design }: { s: Studio; design: Design }) {
  const { sel, update, moveSel, removeSel, sim, assets } = s;
  const selW = sel ? getW(design, sel) : null;
  if (!selW || !sel) return null;
  const fonts = assets.filter((a) => a.kind === KIND.FONT).map((a) => a.name);
  const images = assets.filter((a) => a.kind === KIND.IMAGE).map((a) => a.name);
  const set = (k: string) => (v: unknown) => update(sel, { [k]: v });
  const fontRow = <Row label="font"><select className={field} value={selW.font ?? ""} onChange={(e) => set("font")(e.target.value || undefined)}><option value="">inherit</option>{fonts.map((f) => <option key={f}>{f}</option>)}</select></Row>;
  return <Section title={`${selW.type ?? "box"}${selW.id ? ` · ${selW.id}` : ""}`} right={<div className="flex gap-0.5">
    <Btn kind="quiet" title="Move up" onClick={() => moveSel(-1)}><Icon d={I.up} /></Btn>
    <Btn kind="quiet" title="Move down" onClick={() => moveSel(1)}><Icon d={I.down} /></Btn>
    <Btn kind="quiet" title="Delete" onClick={removeSel}><Icon d={I.trash} /></Btn>
  </div>}>
    <Row label="id"><Txt v={selW.id} on={set("id")} ph="optional" /></Row>
    <div className="grid grid-cols-2 gap-2">
      <Row compact label="x"><Num v={selW.x} on={set("x")} /></Row><Row compact label="y"><Num v={selW.y} on={set("y")} /></Row>
      {selW.type !== "image" && <><Row compact label="w"><Num v={selW.w} on={set("w")} /></Row><Row compact label="h"><Num v={selW.h} on={set("h")} /></Row></>}
    </div>
    <Row label="align"><select className={field} value={selW.align ?? ""} onChange={(e) => set("align")(e.target.value || undefined)}>
      <option value="">top-left (x, y)</option>{["top-mid", "top-right", "left-mid", "center", "right-mid", "bottom-left", "bottom-mid", "bottom-right"].map((a) => <option key={a}>{a}</option>)}</select></Row>
    {selW.type === "text" && <>
      <Row label="text"><textarea className={`${field} h-14 py-1`} value={selW.text ?? ""} onChange={(e) => set("text")(e.target.value)} /></Row>
      <p className="pl-[84px] text-[11.5px] text-faint">{"{pm25} {pm10} {temp} {hum} {band_th} {band_en} {clock} {device}"}</p>
      {fontRow}
      <div className="grid grid-cols-2 gap-2"><Row compact label="size"><Num v={selW.size} on={set("size")} /></Row><Row compact label="align"><select className={field} value={selW.text_align ?? ""} onChange={(e) => set("text_align")(e.target.value || undefined)}><option value="">left</option><option>center</option><option>right</option></select></Row></div>
      <Row label="color"><ColorField v={selW.color} on={set("color")} ph="#RRGGBB, band, $name" design={design} pm25={sim.pm25} /></Row>
      <Row label="typing"><Num v={selW.typing_ms} on={set("typing_ms")} step={10} /></Row>
      <Row label="again after"><Num v={selW.typing_repeat_ms} on={set("typing_repeat_ms")} step={100} /></Row>
      <p className="pl-[84px] text-[11.5px] text-faint">typing: ms per letter, types itself each time its page shows (20…1000). again after: once typed, wait this many ms and type it again (empty = once).</p>
    </>}
    {selW.type === "rain" && <>
      <Row label="letters"><Txt v={selW.chars} on={set("chars")} ph="0123456789ABCDEF" /></Row>
      {fontRow}
      <div className="grid grid-cols-2 gap-2"><Row compact label="size"><Num v={selW.size} on={set("size")} /></Row><Row compact label="speed"><Num v={selW.speed} on={set("speed")} /></Row></div>
      <div className="grid grid-cols-2 gap-2"><Row compact label="dense"><Num v={selW.density} on={set("density")} step={0.1} /></Row><Row compact label="trail"><Num v={selW.trail} on={set("trail")} /></Row></div>
      <Row label="color"><ColorField v={selW.color} on={set("color")} ph="#00FF41, band, $name" design={design} pm25={sim.pm25} /></Row>
      <p className="pl-[84px] text-[11.5px] text-faint">Falling letters. speed 2…20 rows a second, density 0…1, trail 2…16 letters. Max 4 per design.</p>
    </>}
    {selW.type === "image" && <Row label="image"><select className={field} value={selW.src ?? ""} onChange={(e) => set("src")(e.target.value)}>{images.map((f) => <option key={f}>{f}</option>)}</select></Row>}
    {(selW.type ?? "box") === "box" && <>
      <Row label="fill"><ColorField v={selW.bg} on={set("bg")} ph="#RRGGBB, band, band1…5, $name" design={design} pm25={sim.pm25} /></Row>
      <div className="grid grid-cols-2 gap-2"><Row compact label="radius"><Num v={selW.radius} on={set("radius")} /></Row><Row compact label="border"><Num v={selW.border_w} on={set("border_w")} /></Row></div>
      <Row label="border col"><ColorField v={selW.border_color} on={set("border_color")} ph="#RRGGBB" design={design} pm25={sim.pm25} /></Row>
      <Row label="on tap"><select className={field} value={selW.on_click ?? ""} onChange={(e) => set("on_click")(e.target.value || undefined)}>
        <option value="">nothing</option><option value="settings">open board settings</option><option value="home">go to first page</option>
        {design.pages.map((p) => <option key={p.id} value={`page:${p.id}`}>go to {p.title || p.id}</option>)}</select></Row>
    </>}
    <Row label="blink"><Num v={selW.blink_ms} on={set("blink_ms")} step={50} /></Row>
    <div className="space-y-1.5 pt-1">
      <div className="text-mute">when</div>
      <RuleBuilder when={selW.when} onChange={set("when")} widget={selW} design={design} sim={sim} />
    </div>
  </Section>;
}

function PageProps({ s, design }: { s: Studio; design: Design }) {
  const { page, updatePage, removePage, sim } = s;
  const pg = design.pages[page];
  return <Section title={`Page · ${pg.title || pg.id}`} right={page > 0 ? <Btn kind="quiet" title="Delete page" onClick={removePage}><Icon d={I.trash} /></Btn> : undefined}>
    <Row label="title"><Txt v={pg.title} on={(v) => updatePage({ title: v })} /></Row>
    <Row label="id"><Txt v={pg.id} on={(v) => updatePage({ id: v || pg.id })} /></Row>
    <Row label="background"><ColorField v={pg.bg} on={(v) => updatePage({ bg: v })} ph="#RRGGBB or $name" design={design} pm25={sim.pm25} /></Row>
    {page > 0 && <>
      <Row label="show on"><select className={field} value={pg.show_on ?? ""} onChange={(e) => updatePage({ show_on: e.target.value || undefined })}><option value="">only by a tap</option><option value="wake">wake word heard</option><option value="near">board close (fusion)</option></select></Row>
      <Row label="back after"><Num v={pg.timeout_ms} on={(v) => updatePage({ timeout_ms: v })} step={500} /></Row>
    </>}
    <p className="text-[12px] text-faint">Select a widget on the canvas or in Layers to edit it.</p>
  </Section>;
}

export default function Inspector({ s, design }: { s: Studio; design: Design }) {
  const { sel, setDesign, sim, setSim } = s;
  const selW = sel ? getW(design, sel) : null;
  return <aside className="min-h-0 overflow-y-auto border-l border-line bg-panel">
    {selW ? <WidgetProps s={s} design={design} /> : <PageProps s={s} design={design} />}
    <datalist id="color-tokens">
      <option value="band">follows PM2.5</option>
      {BAND_NAMES.map((n, i) => <option key={i} value={`band${i + 1}`}>{n}</option>)}
      {Object.keys(design.palette ?? {}).map((k) => <option key={k} value={`$${k}`}>palette</option>)}
    </datalist>
    <Section title="Band colours (PM2.5)">
      {BAND_NAMES.map((n, i) => {
        const cols: string[] = design.bands?.colors ?? BAND_DEFAULT, c = cols[i] ?? BAND_DEFAULT[i];
        const setBand = (val: string) => { const next = [...cols]; next[i] = val; setDesign({ ...design, bands: { ...(design.bands ?? {}), colors: next } }); };
        return <Row key={i} label={`band${i + 1}`}>
          <div className="flex gap-2"><input type="color" value={/^#[0-9a-f]{6}$/i.test(c) ? c : "#000000"} onChange={(e) => setBand(e.target.value.toUpperCase())} className="h-7 w-9 shrink-0 cursor-pointer rounded border border-line bg-well" />
            <input className={`${field} num`} value={c} onChange={(e) => setBand(e.target.value)} title={n} /></div>
        </Row>;
      })}
      <p className="text-[12px] text-faint">"band" in a fill or colour uses the colour of the current PM2.5 band; band1…band5 always use that one.</p>
    </Section>
    <Section title="Palette">
      {Object.entries(design.palette ?? {}).map(([k, v]) => <Row key={k} label={`$${k}`}>
        <div className="flex gap-2"><input type="color" value={/^#[0-9a-f]{6}$/i.test(v) ? v : "#000000"} onChange={(e) => setDesign({ ...design, palette: { ...design.palette, [k]: e.target.value.toUpperCase() } })} className="h-7 w-9 shrink-0 cursor-pointer rounded border border-line bg-well" />
          <input className={`${field} num`} value={v} onChange={(e) => setDesign({ ...design, palette: { ...design.palette, [k]: e.target.value } })} /></div>
      </Row>)}
    </Section>
    <Section title="Fine-tune values (preview only)">
      {([["pm25", "PM2.5", 200, 1], ["pm10", "PM10", 250, 1], ["temp", "Temp °C", 45, 0.1], ["hum", "Humidity", 100, 1]] as const).map(([k, l, max, st]) =>
        <Row key={k} label={l}><div className="flex items-center gap-2"><input type="range" min={0} max={max} step={st} value={sim[k]} onChange={(e) => setSim({ ...sim, [k]: +e.target.value, nodata: false })} className="w-full" /><span className="num w-9 text-right">{sim[k]}</span></div></Row>)}
      <Row label="Wi-Fi"><select className={field} value={sim.wifi} onChange={(e) => setSim({ ...sim, wifi: +e.target.value as 0 | 1 | 2 })}><option value={1}>connected</option><option value={0}>down (countdown)</option><option value={2}>hotspot</option></select></Row>
      <Row label="Pinned kit"><select className={field} value={sim.pin?.state ?? 0} onChange={(e) => setSim({ ...sim, pin: { ...(sim.pin ?? PIN_DEFAULT), state: +e.target.value as 0 | 1 | 2 } })}><option value={0}>none</option><option value={1}>heard</option><option value={2}>silent 30 s</option></select></Row>
      <Row label="BLE"><select className={field} value={sim.ble ?? 1} onChange={(e) => setSim({ ...sim, ble: +e.target.value as 0 | 1 | 2 })}><option value={0}>off</option><option value={1}>on</option><option value={2}>frame sent</option></select></Row>
      <FusionPanel sim={sim} setSim={setSim} />
      <div className="grid grid-cols-2 gap-2"><Row compact label="clock"><Txt v={sim.clock} on={(v) => setSim({ ...sim, clock: v ?? "" })} ph="live" /></Row><Row compact label="device"><Txt v={sim.device} on={(v) => setSim({ ...sim, device: v ?? "" })} /></Row></div>
    </Section>
  </aside>;
}
