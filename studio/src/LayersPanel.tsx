// The left panel: the page's widgets as a tree (add, select), and the design's assets.
import type { Design, Widget } from "./lib/model";
import { KIND } from "./lib/skinfile";
import { samePath, type Path } from "./lib/designTree";
import { I, Icon, Btn, Section } from "./ui";
import type { Studio } from "./useStudio";

function Tree({ ws, base, depth, sel, setSel }: { ws: Widget[]; base: Path; depth: number; sel: Path | null; setSel: (p: Path) => void }) {
  return <>{ws.map((w, i) => {
    const p = [...base, i], on = samePath(p, sel);
    const raw = w.type === "text" ? (w.text || "text").replace(/\n/g, " ") : w.type === "image" ? (w.src || "image") : w.type === "rain" ? "rain" : "box";
    const label = w.id || (/^[\u{F0000}-\u{FFFFF}]+$/u.test(raw) ? "icon" : raw);
    return <div key={p.join(".")}>
      <button onClick={() => setSel(p)} style={{ paddingLeft: 8 + depth * 14 }}
        className={`flex h-7 w-full items-center gap-2 rounded-md pr-2 text-left ${on ? "bg-raise text-ink" : "text-mute hover:bg-raise/60 hover:text-ink"}`}>
        <Icon d={I[(w.type as keyof typeof I) || "box"] || I.box} className="size-3.5 shrink-0 opacity-80" />
        <span className="truncate">{label}</span>
        {w.when && <span className="ml-auto text-[11px] text-faint">when</span>}
      </button>
      {w.children && <Tree ws={w.children} base={p} depth={depth + 1} sel={sel} setSel={setSel} />}
    </div>;
  })}</>;
}

export default function LayersPanel({ s, design }: { s: Studio; design: Design }) {
  const { page, sel, setSel, addWidget, assets } = s;
  const pg = design.pages[page];
  const hasImages = assets.some((a) => a.kind === KIND.IMAGE);
  return <aside className="min-h-0 overflow-y-auto border-r border-line bg-panel">
    <Section title="Layers" right={<div className="flex gap-0.5">
      <Btn kind="quiet" title="Add box (inside the selected box)" onClick={() => addWidget("box")}><Icon d={I.box} /></Btn>
      <Btn kind="quiet" title="Add text" onClick={() => addWidget("text")}><Icon d={I.text} /></Btn>
      <Btn kind="quiet" title="Add image" onClick={() => addWidget("image")} disabled={!hasImages}><Icon d={I.image} /></Btn>
      <Btn kind="quiet" title="Add digital rain (falling letters that move)" onClick={() => addWidget("rain")}><Icon d={I.rain} /></Btn>
    </div>}>
      <div className="-mx-1">{pg.widgets.length ? <Tree ws={pg.widgets} base={[page]} depth={0} sel={sel} setSel={setSel} /> : <p className="px-2 py-3 text-faint">Empty page. Add a box or a text above.</p>}</div>
    </Section>
    <Section title="Assets" right={<span className="num text-[12px] text-faint">{(assets.reduce((a, x) => a + x.data.length, 0) / 1024).toFixed(0)} KB</span>}>
      <ul className="space-y-1">{assets.map((a) => <li key={a.name} className="flex items-center justify-between gap-2">
        <span className="truncate">{a.name}</span>
        <span className="num shrink-0 text-[12px] text-faint">{a.kind === KIND.IMAGE ? `${a.w}×${a.h}` : `${(a.data.length / 1024).toFixed(0)} KB`}</span>
      </li>)}</ul>
      <p className="text-[12px] text-faint">Open a PNG or TTF to add it. Images are packed as RGB565 + alpha, fonts render at any size.</p>
    </Section>
  </aside>;
}
