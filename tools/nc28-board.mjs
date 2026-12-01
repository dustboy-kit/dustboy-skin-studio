// The board from the agent's machine. When this machine is on the board's network it talks to the board
// itself, because a Studio page served over https (GitHub Pages) cannot call a board's http API. Returns null
// when the board does not answer from here, so nc28-peer asks the page to do it instead.
const base = (addr) => (/^https?:\/\//.test(addr) ? addr : `http://${addr}`).replace(/\/$/, '');
async function call(addr, path, init = {}, ms = 4000) {
  const r = await fetch(base(addr) + path, { ...init, signal: AbortSignal.timeout(ms) });
  return r.json();
}

export const DIRECT = new Set(['board_status', 'board_wake', 'board_home', 'board_upload']);

/** tool: one of DIRECT; addr: the board address the page has; getWasm: () => {ok, lines, bytes} (the page builds) */
export async function boardDirect(tool, addr, getWasm) {
  if (!addr) return null;
  try {
    if (tool === 'board_status') return { via: 'this machine', skin: await call(addr, '/skin'), wakeword: await call(addr, '/wakeword.json') };
    if (tool === 'board_wake') return { via: 'this machine', ...(await call(addr, '/skin/sim/wake', { method: 'POST' })) };
    if (tool === 'board_home') return { via: 'this machine', ...(await call(addr, '/skin/sim/home', { method: 'POST' })) };
    await call(addr, '/skin', {}, 2500);   // board_upload: reachable from here?
  } catch { return null; }
  const b = await getWasm();   // the page builds and checks it, exactly as its own Upload does
  if (!b.ok || !b.bytes) return { ok: false, lines: b.lines };
  const j = await call(addr, '/skin', { method: 'POST', headers: { 'Content-Type': 'application/wasm' }, body: b.bytes }, 30000);
  let name = '';
  try { const i = JSON.parse(j.info); name = ` ${i.title ?? i.name} v${i.version ?? '?'}`; } catch { /* no info */ }
  const line = j.ok ? `board accepted${name}: drawn in ${j.check_ms} ms${j.stored ? ', saved for next boot' : ', NOT saved (no skin partition)'}` : `board refused: ${j.reason ?? JSON.stringify(j)}`;
  return { via: 'this machine', ok: !!j.ok, lines: [...b.lines, line] };
}
