// The Studio's top bar: home, reset, the design's name and version, the engine's status, theme, files,
// "Start from…", Pair AI, Build and Upload.
import { BOARD } from "./lib/boards";
import type { Design } from "./lib/model";
import { I, Icon, field, Btn } from "./ui";
import StartPicker from "./StartPicker";
import UpdatePill from "./UpdatePill";
import { BoardSwitch, GalleryButton, ResetButton } from "./BoardSwitch";
import type { Studio } from "./useStudio";

export type AiButton = { on: boolean; count: number; open: () => void };

export default function TopBar({ s, design, ai }: { s: Studio; design: Design; ai: AiButton }) {
  const { base, designJson, setDesign, setPage, setSel, addLog, status, theme, setTheme, openFile, gallery, sim, startFrom, download, busy, device, setDevice, upload } = s;
  return <header className="flex items-center gap-3 border-b border-line bg-panel px-3">
    <GalleryButton />
    <ResetButton dirty={!!base && designJson !== base.json} name={base?.name ?? ""}
      onReset={() => { if (!base) return; setDesign(JSON.parse(base.json)); setPage(0); setSel(null); addLog(`reset to ${base.name}`); }} />
    <div className="flex items-baseline gap-2 pr-2">
      <a href="?view=gallery" title="Home: the Gallery (your work in the Studio is saved)" className="whitespace-nowrap rounded text-[15px] font-semibold tracking-tight hover:text-ok">DustBoy Skin Studio</a>
      <BoardSwitch board={BOARD.id} />
    </div>
    <div className="w-36 shrink-0"><input aria-label="skin name" className={field} value={design.name ?? ""} onChange={(e) => setDesign({ ...design, name: e.target.value })} /></div>
    <div className="w-20 shrink-0"><input aria-label="version" className={`${field} num`} value={design.version ?? ""} onChange={(e) => setDesign({ ...design, version: e.target.value })} /></div>
    <span className={`inline-flex min-w-0 flex-1 items-center gap-1.5 truncate text-[12px] ${status.ok ? "text-ok" : "text-bad"}`} title={status.text}>
      <Icon d={status.ok ? I.check : I.alert} className="size-3.5 shrink-0" />{status.text}
    </span>
    <div className="ml-auto flex shrink-0 items-center gap-2">
      <UpdatePill />
      <div className="inline-flex rounded-md border border-line p-0.5" role="group" aria-label="theme">
        {([["graphite", "#17191d", "#3bccff"], ["ocean", "#101a2c", "#5eead4"], ["paper", "#faf7ef", "#0b6e78"]] as const).map(([t, bg, ac]) =>
          <button key={t} title={`${t} theme`} onClick={() => setTheme(t)} className={`grid size-6 place-items-center rounded ${theme === t ? "bg-raise ring-1 ring-line-strong" : ""}`}>
            <span className="size-3.5 rounded-full ring-1 ring-black/20" style={{ background: `linear-gradient(135deg, ${bg} 50%, ${ac} 50%)` }} /></button>)}
      </div>
      <label className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-line bg-raise px-2.5 hover:border-line-strong">
        <Icon d={I.open} />Open
        <input type="file" className="hidden" accept=".json,.wasm,.ttf,.otf,.png,.jpg,.jpeg" onChange={(e) => { const f = e.target.files?.[0]; if (f) openFile(f); e.target.value = ""; }} />
      </label>
      <button onClick={ai.open} title="Pair AI agents: they edit this design live, together, and send it to the board"
        className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 hover:border-line-strong ${ai.count ? "border-ok/70 bg-raise text-ok" : "border-line bg-raise text-ink"}`}>
        <span className={`size-2 rounded-full ${ai.count ? "bg-ok" : ai.on ? "animate-pulse bg-warn" : "bg-line-strong"}`} />{ai.count > 1 ? `${ai.count} AIs` : ai.count ? "AI paired" : "Pair AI"}</button>
      <StartPicker designs={gallery} sim={sim} onPick={startFrom} />
      <Btn title="Download design.json" onClick={() => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(design, null, 1)], { type: "application/json" })); a.download = `${design.name || "design"}.json`; a.click(); }}>Save design</Btn>
      <Btn kind="primary" onClick={download} disabled={!!busy}><Icon d={I.download} />{busy || "Build .skin.wasm"}</Btn>
      <div className="flex items-center">
        <input aria-label="board address" className={`${field} !w-44 rounded-r-none`} placeholder="board IP, e.g. 192.168.1.57" value={device} onChange={(e) => setDevice(e.target.value)} />
        <button onClick={upload} disabled={!device.trim() || !!busy || !!BOARD.note} title={BOARD.note} className="inline-flex h-7 items-center gap-1.5 rounded-r-md border border-l-0 border-line bg-raise px-2.5 hover:border-line-strong disabled:opacity-40"><Icon d={I.upload} />Upload</button>
      </div>
    </div>
  </header>;
}
