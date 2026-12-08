// "Pair an AI": the code an agent pairs with, the one line that gives the agent the Studio's tools, the link's
// state, and what the agent has done so far (also in the log under the canvas).
import { useState } from "react";
import type { Link } from "./usePeerLink";
import { I, Icon } from "./ui";
import { RELAY } from "./lib/peer.js";

const MCP_LINE = "claude mcp add nc28 -- node <your checkout>/tools/nc28-peer.mjs";

function Copy({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return <button onClick={() => { navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1200); }); }}
    className="shrink-0 rounded-md border border-line bg-raise px-2 py-1 text-[12px] text-ink hover:border-line-strong" aria-label={label}>{done ? "copied" : "copy"}</button>;
}

export default function PairPanel({ open, onClose, link }: { open: boolean; onClose: () => void; link: Link }) {
  if (!open) return null;
  const custom = link.relay !== RELAY;   // the agent must use the same relay: say it in the request
  const ask = link.code ? `Pair with the NC28 Skin Studio, code ${link.code}${custom ? `, relay ${link.relay}` : ""}, then ` : "";
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div role="dialog" aria-label="pair an AI agent" className="max-h-[86vh] w-[min(580px,94vw)] overflow-y-auto rounded-[10px] border border-line bg-panel p-4 shadow-[0_18px_50px_-12px_rgb(0_0_0/0.8)]">
      <div className="mb-1 flex items-baseline justify-between">
        <span className="text-[15px] font-semibold text-ink">Pair AI agents</span>
        <button onClick={onClose} className="rounded px-2 text-mute hover:text-ink" aria-label="close">✕</button>
      </div>
      <p className="mb-3 text-[12px] text-faint">Agents on your computers (Claude Code, Codex, any MCP client) edit this design while you watch, together: up to 4 join with the same code, each in its own colour, and they talk in the room's chat (you can too). They look at the preview, set the sensors, run the board's checks and send the skin to the board. Each connects to this page directly over WebRTC; the pairing goes through DustBoy's own relay, which only ever sees ciphertext.</p>

      {!link.code ? <button onClick={() => link.start()} className="mb-3 inline-flex items-center gap-2 rounded-md bg-ok px-3 py-1.5 font-medium text-ground hover:brightness-110">
        <Icon d={I.wave} className="size-4" />Make a pairing code</button>
      : <div className="mb-3 rounded-md border border-line bg-well p-3">
          <div className="flex items-center gap-3">
            <span className="font-mono text-[26px] font-semibold tracking-[0.12em] text-ink" aria-label="pairing code">{link.code}</span>
            <Copy text={link.code} label="copy the code" />
            <span className="ml-auto flex flex-wrap items-center justify-end gap-1.5 text-[12px]">
              {link.agents.length ? link.agents.map((a) => <span key={a.id} className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-ink" style={{ boxShadow: `inset 0 0 0 1px ${a.color}` }}>
                <span className="size-2 rounded-full" style={{ background: a.color }} />{a.name}</span>)
                : <><span className="size-2.5 animate-pulse rounded-full bg-warn" /><span className="text-mute">no agent yet</span></>}
            </span>
          </div>
          <p className="mt-1 truncate text-[12px] text-mute" aria-live="polite" title={link.status}>{link.status}</p>
        </div>}

      <ol className="mb-3 space-y-2 text-[12.5px] text-mute">
        <li><span className="text-ink">1. Once, give your agent the Studio's tools</span> (from a checkout of dustboy-skin-studio):
          <div className="mt-1 flex items-center gap-2"><code className="min-w-0 flex-1 truncate rounded bg-well px-2 py-1 font-mono text-[11.5px] text-ink">{MCP_LINE}</code><Copy text={MCP_LINE} label="copy the command" /></div></li>
        <li><span className="text-ink">2. Tell the agent the code</span> and what you want:
          <div className="mt-1 flex items-center gap-2"><code className="min-w-0 flex-1 truncate rounded bg-well px-2 py-1 font-mono text-[11.5px] text-ink">{ask || "make a code first"}make the clock bigger</code>{link.code && <Copy text={`${ask}make the clock bigger`} label="copy the request" />}</div></li>
      </ol>

      {link.code && <>
        <div className="mb-1 text-[12px] font-medium text-mute">What the agent did</div>
        <div className="mb-3 h-28 overflow-y-auto rounded-md border border-line bg-well px-2 py-1 font-mono text-[11.5px] leading-5 text-mute">
          {link.acts.length ? link.acts.map((a, i) => <div key={i} className="truncate" title={a}>{a}</div>) : <div className="text-faint">nothing yet</div>}
        </div>
      </>}
      <div className="flex items-center gap-3 text-[11.5px] text-faint">
        <span className="min-w-0 flex-1 truncate" title={link.relay}>relay: {link.relay.replace(/^wss:\/\//, "")}{custom ? " (yours)" : ""}</span>
        {link.code && <button onClick={link.stop} className="rounded-md border border-line bg-raise px-2.5 py-1 text-[12.5px] text-ink hover:border-bad hover:text-bad">Stop</button>}
      </div>
    </div>
  </div>;
}
