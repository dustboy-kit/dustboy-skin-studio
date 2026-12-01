// The wake word, picked in the Studio (opened from the Flow's Wake word node): "dust boy" built into the board,
// the ready-made models on this site, or a model of your own (kept in this browser). Send it to the board now,
// or let Upload send it with the design. The board checks every model again before it listens for it.
import { useEffect, useState } from "react";
import { BUILTIN, SENSITIVITY, boardWake, myModels, readModel, removeMine, saveMine, select, selected, sendModel, sendSensitivity, siteModels,
  type BoardWake, type MyModel, type WakeModel } from "./lib/wakewords";
import { I, Icon, field } from "./ui";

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
  const [drag, setDrag] = useState(false);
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
  // the two files can come together (one pick, or a drop) or one after the other; with both, the model is added
  const addFiles = async (list: File[]) => {
    const got = { ...files };
    for (const f of list) { if (/\.json$/i.test(f.name)) got.json = f; else if (/\.tflite$/i.test(f.name)) got.tflite = f; }
    setFiles(got);
    if (!got.json || !got.tflite) { setMsg(got.json ? `Got ${got.json.name}: now the .tflite model file.` : got.tflite ? `Got ${got.tflite.name}: now its .json manifest.` : "Pick a .json manifest and a .tflite model."); return; }
    const bytes = new Uint8Array(await got.tflite.arrayBuffer());
    const m = readModel(await got.json.text(), got.tflite.name, bytes);
    setFiles({});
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
      <div onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); addFiles([...e.dataTransfer.files]); }}
        className={`mb-3 rounded-md border-2 border-dashed p-3 text-center ${drag ? "border-ok bg-raise" : "border-line-strong"}`}>
        <div className="text-[13px] font-medium text-ink">Add your own model</div>
        <p className="mb-2 text-[12px] text-faint">Drop its two files here (the .json manifest and the .tflite model), or</p>
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-ok/70 bg-raise px-3 py-1.5 font-medium text-ink hover:border-ok hover:bg-ground">
          <Icon d={I.upload} className="size-4" />Choose the 2 files…
          <input type="file" multiple accept=".json,.tflite" className="hidden" onChange={(e) => { addFiles([...(e.target.files ?? [])]); e.target.value = ""; }} />
        </label>
        {(files.json || files.tflite) && <p className="mt-1 text-[12px] text-warn">{files.json ? `${files.json.name} ✓ · waiting for the .tflite` : `${files.tflite!.name} ✓ · waiting for the .json`}</p>}
        <p className="mt-2 text-[11.5px] text-faint">An ESPHome micro_wake_word model: train one with microWakeWord, or take one from esphome/micro-wake-word-models.</p>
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
