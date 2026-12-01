// The wake word, picked in the Studio (opened from the Flow's Wake word node): "dust boy" built into the board,
// the ready-made models on this site, or a model of your own (kept in this browser). Send it to the board now,
// or let Upload send it with the design. The board checks every model again before it listens for it.
import { useEffect, useState } from "react";
import { BUILTIN, SENSITIVITY, boardWake, myModels, readModel, removeMine, saveMine, select, selected, sendModel, sendSensitivity, siteModels,
  type BoardWake, type MyModel, type WakeModel } from "./lib/wakewords";
import { field } from "./ui";

export default function WakeWordPanel({ open, onClose, device, onChanged, addLog }: {
  open: boolean; onClose: () => void; device: string; onChanged: () => void; addLog: (s: string) => void;
}) {
  const [site, setSite] = useState<WakeModel[]>([]);
  const [mine, setMine] = useState<MyModel[]>([]);
  const [pick, setPick] = useState<string | null>(selected());
  const [board, setBoard] = useState<BoardWake | null>(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<{ json?: File; tflite?: File }>({});
  const addr = device.trim();
  const refreshBoard = () => { if (addr) boardWake(addr).then(setBoard); else setBoard(null); };
  useEffect(() => {
    if (!open) return;
    siteModels().then(setSite).catch(() => setSite([]));
    myModels().then(setMine).catch(() => setMine([]));
    setPick(selected()); setMsg(""); refreshBoard();
  }, [open, addr]);   // refreshBoard reads addr
  if (!open) return null;
  const all: WakeModel[] = [BUILTIN, ...site, ...mine];
  const chosen = all.find((m) => m.name === pick) ?? null;
  const choose = (name: string) => { setPick(name); select(name); };
  const add = async () => {
    if (!files.json || !files.tflite) { setMsg("Pick both files: the manifest (.json) and the model (.tflite)."); return; }
    const bytes = new Uint8Array(await files.tflite.arrayBuffer());
    const m = readModel(await files.json.text(), files.tflite.name, bytes);
    if (typeof m === "string") { setMsg(`Not added: ${m}`); return; }
    if (all.some((x) => x.name === m.name && x.source !== "mine")) { setMsg(`Not added: "${m.name}" is already in the list`); return; }
    await saveMine({ ...m, bytes });
    setMine(await myModels()); choose(m.name); setFiles({});
    setMsg(`Added "${m.title}". It stays in this browser.`);
  };
  const send = async () => {
    if (!chosen) { setMsg("Pick a wake word first."); return; }
    if (!addr) { setMsg("Type the board's address next to Upload first."); return; }
    setBusy(true); setMsg("");
    const why = await sendModel(addr, chosen, mine, setMsg);
    setBusy(false);
    setMsg(why ? `Not changed: ${why}` : `The board listens for "${chosen.word}" now.`);
    addLog(why ? `wake word not sent: ${why}` : `wake word on ${addr}: ${chosen.title}`);
    refreshBoard(); onChanged();
  };
  const sensitivity = async (level: string) => {
    if (!addr) return;
    const why = await sendSensitivity(addr, level);
    setMsg(why ? `Sensitivity not changed: ${why}` : `Sensitivity: ${level}`);
    refreshBoard();
  };
  const kb = (n?: number) => (n ? ` · ${Math.round(n / 1024)} KB` : "");
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div role="dialog" aria-label="wake word" className="max-h-[86vh] w-[min(560px,94vw)] overflow-y-auto rounded-[10px] border border-line bg-panel p-4 shadow-[0_18px_50px_-12px_rgb(0_0_0/0.8)]">
      <div className="mb-1 flex items-baseline justify-between">
        <span className="text-[15px] font-semibold text-ink">Wake word</span>
        <button onClick={onClose} className="rounded px-2 text-mute hover:text-ink" aria-label="close">✕</button>
      </div>
      <p className="mb-3 text-[12px] text-faint">What the board listens for. Send it now, or Upload sends it with the design. It is not part of the .skin.wasm, so a shared design never changes someone else's wake word.</p>
      <p className="mb-3 text-[12.5px] text-mute">
        {!addr ? "No board address: type it next to Upload."
          : board ? <>On the board ({addr}): <b className="text-ink">{board.title}</b> · {board.source === "built in" ? "built in" : `from ${board.source}`} · sensitivity {board.sensitivity} ({board.cutoff})</>
          : `The board at ${addr} does not answer (or this page is served over https).`}
      </p>
      <ul className="mb-3 divide-y divide-line rounded-md border border-line">
        {all.map((m) => <li key={`${m.source}:${m.name}`}>
          <label className={`flex cursor-pointer items-center gap-3 px-3 py-2 ${pick === m.name ? "bg-raise" : "hover:bg-raise/60"}`}>
            <input type="radio" name="wake" checked={pick === m.name} onChange={() => choose(m.name)} className="accent-[var(--color-ok)]" />
            <span className="min-w-0 flex-1 truncate text-ink">{m.title}<span className="ml-2 text-[12px] text-faint">“{m.word}”</span></span>
            <span className="shrink-0 text-[12px] text-faint">{m.source === "builtin" ? "always on the board" : m.source === "site" ? `ready-made${kb(m.size)}` : `yours${kb(m.size)}`}</span>
            {board && board.name === (m.source === "builtin" ? "builtin" : m.name) && <span className="shrink-0 text-[11px] text-ok">on the board</span>}
            {m.source === "mine" && <button onClick={async (e) => { e.preventDefault(); await removeMine(m.name); setMine(await myModels()); if (pick === m.name) choose(BUILTIN.name); }}
              className="shrink-0 rounded px-1.5 text-[12px] text-faint hover:text-bad" title="Remove from this browser">remove</button>}
          </label>
        </li>)}
      </ul>
      <div className="mb-3 rounded-md border border-line p-3">
        <div className="mb-1 text-[12.5px] text-ink">Add your own model</div>
        <p className="mb-2 text-[12px] text-faint">An ESPHome micro_wake_word model: its manifest (.json) and its .tflite file. Train one with microWakeWord, or take one from esphome/micro-wake-word-models.</p>
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-mute">
          <label className="flex items-center gap-1">manifest <input type="file" accept=".json" onChange={(e) => setFiles({ ...files, json: e.target.files?.[0] })} className="max-w-[170px]" /></label>
          <label className="flex items-center gap-1">model <input type="file" accept=".tflite" onChange={(e) => setFiles({ ...files, tflite: e.target.files?.[0] })} className="max-w-[170px]" /></label>
          <button onClick={add} className="rounded-md border border-line bg-raise px-2.5 py-1 text-ink hover:border-line-strong">Add</button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-[12.5px] text-mute">Sensitivity
          <select className={`${field} !w-28`} value={board?.sensitivity ?? "normal"} disabled={!board} onChange={(e) => sensitivity(e.target.value)}>
            {SENSITIVITY.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
        <span className="min-w-0 flex-1 truncate text-[12px] text-mute" aria-live="polite">{msg}</span>
        <button onClick={send} disabled={busy || !chosen || !addr} className="rounded-md bg-ok px-3 py-1.5 font-medium text-ground hover:brightness-110 disabled:opacity-40">{busy ? "Sending…" : "Send to board"}</button>
      </div>
    </div>
  </div>;
}
