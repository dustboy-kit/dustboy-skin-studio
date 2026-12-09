// Remote draw (Nat, 2026-12-09): with ?peer=<id> the page becomes a PeerJS peer (1.5.4, default cloud server) and
// an agent on the other end (claude.ai through a bridge) paints on a layer over the preview screen.
//   {op:"say"|"draw", text:"CLEAR #hex"}                 fill the screen
//   {op:"say"|"draw", text:'PIXELS [[x,y,"#hex"],...]'}  paint pixels, in the screen's real resolution;
//                                                        [x,y,"#hex",w,h] paints a w x h rectangle
//   {op:"read_replies"}                                  the screen size and a short note
// Replies are JSON {ok:true, screen:"..."}. The layer is not part of the design: it is never built into a skin
// and never sent to a board. "clear" in the pill wipes it.
import { useEffect, useRef, useState } from "react";

const PEERJS = "https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js";
const MAX_PIXELS = 4096;   // per message
const HEX = /^#[0-9a-f]{3,8}$/i;

type Conn = { open: boolean; send: (d: string) => void; on: (ev: string, f: (x?: unknown) => void) => void };
type PeerT = { on: (ev: string, f: (x: never) => void) => void; destroy: () => void };
declare global { interface Window { Peer?: new (id: string) => PeerT } }

export const REMOTE_PEER = new URLSearchParams(location.search).get("peer");

function loadPeerJs(): Promise<void> {
  if (window.Peer) return Promise.resolve();
  return new Promise((ok, bad) => {
    const s = document.createElement("script");
    s.src = PEERJS; s.onload = () => ok(); s.onerror = () => bad(new Error("PeerJS did not load"));
    document.head.appendChild(s);
  });
}

/** Runs one command on the layer; returns what to tell the agent, or null when the text is not a command. */
export function drawCommand(cx: CanvasRenderingContext2D, w: number, h: number, text: string): string | null {
  const t = String(text).trim();
  if (/^CLEAR\b/i.test(t)) {
    const c = t.split(/\s+/)[1];
    cx.clearRect(0, 0, w, h);
    if (c && HEX.test(c)) { cx.fillStyle = c; cx.fillRect(0, 0, w, h); }
    return c && HEX.test(c) ? `cleared to ${c}` : "cleared (the design shows through)";
  }
  const m = t.match(/^PIXELS\s+([\s\S]+)$/i);
  if (!m) return null;
  let arr: unknown;
  try { arr = JSON.parse(m[1]); } catch { return "bad PIXELS json"; }
  if (!Array.isArray(arr)) return "PIXELS wants an array of [x,y,\"#hex\"]";
  let n = 0;
  for (const p of arr.slice(0, MAX_PIXELS)) {
    if (!Array.isArray(p)) continue;
    const [x, y, c, rw = 1, rh = 1] = p as [number, number, string, number?, number?];   // [x,y,c] a pixel, [x,y,c,w,h] a rectangle
    if (![x, y, rw, rh].every(Number.isInteger) || rw < 1 || rh < 1) continue;
    const x0 = Math.max(0, x), y0 = Math.max(0, y), x1 = Math.min(w, x + rw), y1 = Math.min(h, y + rh);
    if (x1 <= x0 || y1 <= y0) continue;
    cx.fillStyle = typeof c === "string" && HEX.test(c) ? c : "#000000";
    cx.fillRect(x0, y0, x1 - x0, y1 - y0); n += (x1 - x0) * (y1 - y0);
  }
  return `drew ${n} pixels` + (arr.length > MAX_PIXELS ? ` (only the first ${MAX_PIXELS} entries of a message are drawn)` : "");
}

export function RemoteDraw({ w, h }: { w: number; h: number }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState("connecting");
  const [used, setUsed] = useState(false);
  const [conns, setConns] = useState(0);
  useEffect(() => {
    if (!REMOTE_PEER) return;
    let peer: PeerT | undefined, gone = false;
    loadPeerJs().then(() => {
      if (gone || !window.Peer) return;
      peer = new window.Peer(REMOTE_PEER);
      peer.on("open", () => setStatus("waiting for the agent"));
      peer.on("error", (e: { type?: string }) => setStatus("error: " + (e?.type ?? "unknown")));
      peer.on("connection", (c: Conn) => {
        c.on("open", () => { setConns((k) => k + 1); setStatus("agent connected"); });
        c.on("close", () => setConns((k) => Math.max(0, k - 1)));
        c.on("data", (raw) => {
          let m: { op?: string; text?: string } | null = null;
          try { m = typeof raw === "string" ? JSON.parse(raw) : (raw as typeof m); } catch { m = null; }
          const reply = (o: object) => c.send(JSON.stringify(o));
          if (!m || typeof m !== "object" || !m.op) return reply({ error: "send JSON {op, text}" });
          if (m.op === "read_replies" || m.op === "read_screen")
            return reply({ ok: true, screen: `screen ${w}x${h} RGB565 (DustBoy NC28 preview). CLEAR #hex fills it; PIXELS [[x,y,"#hex"],...] paints, x 0..${w - 1}, y 0..${h - 1}; [x,y,"#hex",w,h] fills a w x h rectangle; up to ${MAX_PIXELS} entries per message. Drawn on a layer over the preview only: nothing goes to the board.` });
          if (m.op === "say" || m.op === "draw") {
            const cx = cv.current?.getContext("2d");
            if (!cx) return reply({ error: "screen not ready" });
            const d = drawCommand(cx, w, h, m.text ?? "");
            if (d) setUsed(true);
            return reply({ ok: true, screen: d ?? "use CLEAR #hex or PIXELS [[x,y,\"#hex\"],...]" });
          }
          reply({ error: "op not allowed" });
        });
      });
    }).catch((e: Error) => setStatus(e.message));
    return () => { gone = true; peer?.destroy(); };
  }, [w, h]);
  if (!REMOTE_PEER) return null;
  const clear = () => { cv.current?.getContext("2d")?.clearRect(0, 0, w, h); setUsed(false); };
  return <>
    <canvas ref={cv} width={w} height={h} className={`pointer-events-none absolute inset-0 size-full [image-rendering:pixelated] ${used ? "" : "invisible"}`} />
    <div data-no-pan className="absolute -top-8 left-0 flex items-center gap-2 whitespace-nowrap rounded-full border border-line bg-panel/90 px-2.5 py-0.5 text-[11px] text-mute">
      <span className={`size-2 rounded-full ${conns ? "bg-emerald-400" : "bg-amber-400"}`} />
      remote draw · {REMOTE_PEER} · {status}
      {used && <button onClick={clear} className="text-ink underline">clear</button>}
    </div>
  </>;
}
