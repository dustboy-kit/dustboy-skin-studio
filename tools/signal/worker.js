// dustboy-signal: the NC28 Skin Studio's own pairing relay (a Cloudflare Worker, one in-memory Durable Object per
// room). The Studio page and the agents' MCP servers (tools/nc28-peer.mjs) meet on a room named by their pairing
// code, swap WebRTC offers and answers, then talk peer to peer.
//
//   GET /room/<topic>   WebSocket upgrade. Every text message goes to the other sockets in the room; the last few
//                       are kept in memory for a peer that joins later. One page and up to 7 agents per room.
//
// The room name is a hash of the code and every message is AES-GCM ciphertext keyed by it (studio/src/lib/peer.js),
// so this relay never sees an offer, an address or a byte of a session. Nothing goes to storage; a room is gone when
// its sockets close or after 10 quiet minutes. Same protocol as OraclePet's tools/signal, which it started from.
const TOPIC = /^[a-f0-9]{32}$/;
const KEEP = 8;           // messages replayed to a late joiner
const MAX_MSG = 16384;    // bytes
const MAX_SOCKETS = 8;    // a page and the agents working with it
const IDLE_MS = 10 * 60 * 1000;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/') return new Response('dustboy-signal: pairing relay for the NC28 Skin Studio, https://dustboy-kit.github.io/dustboy-skin-studio/\n', { headers: { 'content-type': 'text/plain' } });
    const m = url.pathname.match(/^\/room\/([^/]+)$/);
    if (!m || !TOPIC.test(m[1])) return new Response('not found', { status: 404 });
    if (req.headers.get('upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
    return env.ROOM.get(env.ROOM.idFromName(m[1])).fetch(req);
  },
};

export class Room {
  constructor(state) {
    this.state = state;
    this.sockets = new Set();
    this.recent = [];
    this.timer = null;
  }

  async fetch() {
    if (this.sockets.size >= MAX_SOCKETS) return new Response('room full', { status: 429 });
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    this.sockets.add(server);
    for (const m of this.recent) server.send(m);
    this.touch();
    server.addEventListener('message', (ev) => {
      const data = typeof ev.data === 'string' ? ev.data : '';
      if (!data || data.length > MAX_MSG) return;
      this.recent.push(data);
      if (this.recent.length > KEEP) this.recent.shift();
      for (const s of this.sockets) if (s !== server) { try { s.send(data); } catch {} }
      this.touch();
    });
    const drop = () => {
      this.sockets.delete(server);
      if (!this.sockets.size) this.recent = [];
    };
    server.addEventListener('close', drop);
    server.addEventListener('error', drop);
    return new Response(null, { status: 101, webSocket: client });
  }

  touch() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { for (const s of this.sockets) { try { s.close(1000, 'idle'); } catch {} } this.sockets.clear(); this.recent = []; }, IDLE_MS);
  }
}
