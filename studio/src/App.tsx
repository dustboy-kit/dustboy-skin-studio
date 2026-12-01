// The NC28 Skin Studio: one design, its pages on a live canvas drawn by the real engine, the panels around it,
// the Flow stage and the code view. State and actions live in useStudio; the panels are their own files.
import { lazy, Suspense, useEffect, useState } from "react";
import Flow from "./Flow";
import { I, Icon, Btn } from "./ui";
import { validate } from "./lib/validate";
import { KIND } from "./lib/skinfile";
import { useStudio } from "./useStudio";
import TopBar from "./TopBar";
import LayersPanel from "./LayersPanel";
import Inspector from "./Inspector";
import { CanvasStage, EditRow } from "./CanvasStage";
import { useBoardWakeWord } from "./useBoardWakeWord";
import WakeWordPanel from "./WakeWordPanel";
import { Footer } from "./Version";
import PairPanel from "./PairPanel";
import { usePeerLink, useStudioPort } from "./usePeerLink";

const CodePanel = lazy(() => import("./CodePanel"));   // the editor loads when the code view opens

export default function App() {
  const s = useStudio();
  const [wakeOpen, setWakeOpen] = useState(false);
  const [wakeTick, setWakeTick] = useState(0);
  const wake = useBoardWakeWord(s.device, wakeTick);   // the wake word the board at that address listens for
  const [pairOpen, setPairOpen] = useState(false);
  const link = usePeerLink(useStudioPort(s), s.addLog);   // an AI agent paired over WebRTC edits live
  useEffect(() => { if (link.agent) setPairOpen(false); }, [link.agent]);   // paired: the canvas shows the agent at work
  const { design, status, page, setPage, setSel, view, setView, pendingSel, thumbs, update, addLog, addPage, duplicatePage, deletePage,
    addLinkButton, layout, codeScope, setCodeScope, base, applyYaml, toYPath, sel, yamlCursor, verifyDesign, assets, report, log } = s;
  if (!design) return <div className="grid h-full place-items-center text-mute">{status.text}</div>;
  const fonts = assets.filter((a) => a.kind === KIND.FONT).map((a) => a.name);
  const images = assets.filter((a) => a.kind === KIND.IMAGE).map((a) => a.name);
  return (
    <div className="grid h-full grid-rows-[48px_1fr_22px]">
      <TopBar s={s} design={design} ai={{ on: !!link.code, count: link.agents.length, open: () => setPairOpen(true) }} />
      <div className="grid min-h-0 grid-cols-[232px_minmax(0,1fr)_300px]">
        <LayersPanel s={s} design={design} />

        {/* ---------------- center: page tabs + canvas (or the Flow stage) + code + log */}
        <main className="flex min-h-0 min-w-0 flex-col bg-ground">
          <nav className="flex items-end gap-1 border-b border-line bg-panel px-3 pt-2" role="tablist">
            <button role="tab" aria-selected={view === "flow"} onClick={() => setView("flow")} title="Storyboard: how the pages connect"
              className={`mr-2 inline-flex h-8 items-center gap-1.5 rounded-t-md border border-b-0 px-3 font-medium ${view === "flow" ? "border-ok bg-ground text-ok" : "border-line text-ok hover:bg-raise"}`}>
              <Icon d={I.flow} className="size-4" />Flow</button>
            {design.pages.map((p, i) => <button key={i} role="tab" aria-selected={view === "edit" && i === page} onClick={() => { setView("edit"); setPage(i); }}
              className={`h-8 rounded-t-md border border-b-0 px-3 ${view === "edit" && i === page ? "border-line bg-ground text-ink" : "border-transparent text-mute hover:text-ink"}`}>
              {p.title || p.id}{p.show_on === "wake" && <span className="ml-1.5 text-[11px] text-faint">wake</span>}
            </button>)}
            <Btn kind="quiet" title="Add page" onClick={addPage}><Icon d={I.plus} /></Btn>
          </nav>
          {view === "flow" ? <Flow design={design} thumbs={thumbs} current={page} wake={wake} wakeFrom={wake ? s.device.trim() : undefined} onWake={() => setWakeOpen(true)}
            onOpen={(i) => { setView("edit"); setPage(i); }}
            onPick={(p) => { setView("edit"); if (p[0] === page) setSel(p); else { pendingSel.current = p; setPage(p[0]); } }}
            onLink={(l) => { update(l.path, { on_click: l.target || undefined }); addLog(l.target ? `link: ${l.target}` : "link removed"); }}
            onAddPage={() => { addPage(); setView("flow"); }} onDuplicatePage={duplicatePage} onDeletePage={deletePage} onAddButton={addLinkButton} /> : <>
            <EditRow s={s} />
            <div className="flex min-h-0 flex-1">
              <CanvasStage s={s} design={design} ai={link.code ? { agents: link.agents, focus: link.focus, feed: link.feed, chat: link.chat, open: () => setPairOpen(true), say: link.say } : undefined} />
              {layout !== "visual" && <Suspense fallback={<div className="flex flex-1 items-center justify-center border-l border-line bg-panel text-faint">opening the editor…</div>}>
                <CodePanel full={layout === "code"} verify={verifyDesign} value={codeScope === "page" ? design.pages[page] : design} scope={codeScope} onScope={setCodeScope}
                  scopeKey={`${codeScope}:${codeScope === "page" ? page : ""}:${base?.name ?? ""}`}
                  onApply={applyYaml} selPath={toYPath(sel)} onCursorPath={yamlCursor} fonts={fonts}
                  check={(v) => validate(v, codeScope, { fonts, images, palette: design.palette ?? {} }, design.pages.map((p) => p.id))} /></Suspense>}
            </div></>}
          <div className="h-28 shrink-0 overflow-y-auto border-t border-line bg-panel px-3 py-2 font-mono text-[11.5px] leading-5 text-mute">
            {report && <div className={report.ok ? "text-ok" : "text-bad"}>{report.lines.map((l, i) => <div key={i}>{l}</div>)}</div>}
            {log.map((l, i) => <div key={i}>{l}</div>)}
            {!report && !log.length && <div className="text-faint">Build runs the same checks the board runs before it accepts a skin: file rules, then a dry run of every state with time limits.</div>}
          </div>
        </main>

        <Inspector s={s} design={design} />
        <PairPanel open={pairOpen} onClose={() => setPairOpen(false)} link={link} />
        <WakeWordPanel open={wakeOpen} onClose={() => setWakeOpen(false)} device={s.device} addLog={addLog} onChanged={() => setWakeTick((k) => k + 1)} />
      </div>
      <Footer />
    </div>
  );
}
