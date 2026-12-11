#!/usr/bin/env node
// nc28-peer: the NC28 Skin Studio's tools for an AI agent (MCP over stdio), joined to the Studio page in the
// person's browser over WebRTC. The agent edits the design there while the person watches, looks at the
// preview, sets the sensors, runs the board's checks and sends the skin to the board on that network.
//
//   claude mcp add nc28 -- node /path/to/dustboy-skin-studio/tools/nc28-peer.mjs
//   then: "pair with the Studio, code 7KQ2-M9XD-PL4C, and ..."   (the page's Pair AI button shows the code)
//
// Pairing goes through the relay with messages encrypted by the code; after that the page and this process
// talk peer to peer (studio/src/lib/peer.js). NC28_RELAY=wss://... picks another relay.
import { hostname } from 'node:os';
import { answer, normCode, Peer } from '../studio/src/lib/peer.js';
import { boardDirect, DIRECT } from './nc28-board.mjs';
import { rtc } from './peer-rtc.mjs';

const VERSION = '1.2.0';
const NAME = (process.env.NC28_PEER_NAME || hostname()).replace(/\.local$/, '');
const RELAY = process.env.NC28_RELAY || undefined;
const log = (...a) => process.stderr.write(`[nc28-peer] ${a.join(' ')}\n`);

// ---- the link ------------------------------------------------------------------------------------------
let page = null, pairing = null, pageInfo = null;
const waiters = [];
let pairArgs = null;   // to join again with the same code when the page reloads
let pairGen = 0;   // each pairWith is one generation; a superseded one closes itself and takes no seat
async function pairWith(code, relay = RELAY, name = NAME) {
  const c = normCode(code);
  if (c.length !== 12) throw new Error('the pairing code has 12 letters and digits, like 7KQ2-M9XD-PL4C (the Studio page shows it under Pair AI)');
  if (!globalThis.WebSocket) throw new Error(`nc28-peer needs Node 22 or newer (WebSocket built in); this is Node ${process.version}`);
  pairArgs = { code: c, relay, name };
  const gen = ++pairGen;
  pairing?.close(); pairing = null;
  const RTC = await rtc(log);
  // A listener that outlives its generation answered every new offer of the page and closed the link this
  // process already had, which made the room show "left / joined" twice a second. Each listener now closes
  // itself when it seats (or when a newer pairWith started), so one process holds at most one seat.
  let mine = null, seated = false;
  const h = await answer(c, {
    RTC, relay, name, onStatus: (s) => log(s),
    onPeer: (p) => {
      if (gen !== pairGen || seated) { p.close(); return; }
      seated = true;
      mine?.close();
      page?.close();
      page = p;
      p.handle('hello', () => ({ name, version: VERSION }));
      p.addEventListener('close', () => {
        if (page !== p) return;
        page = null; pageInfo = null;
        log('the page left; joining again with the same code');
        setTimeout(() => { if (gen === pairGen && !page) pairWith(pairArgs.code, pairArgs.relay, pairArgs.name).catch((e) => log(e.message)); }, 1000);
      });
      p.call('hello', {}).then((i) => { pageInfo = i; }).catch(() => {});
      log('paired with the Studio page');
      waiters.splice(0).forEach((w) => w());
    },
  });
  mine = h;
  if (gen !== pairGen || seated) { h.close(); if (gen !== pairGen) return; }
  pairing = { code: c, close: () => h.close() };
}
const waitPage = (ms) => new Promise((resolve) => { if (page?.open) return resolve(true); const t = setTimeout(() => resolve(false), ms); waiters.push(() => { clearTimeout(t); resolve(true); }); });
async function toPage(action, args, timeoutMs = 30000) {
  if (!page?.open) {
    if (!pairing) throw new Error('Not paired. In the NC28 Skin Studio press "Pair AI", make a code, and call studio_pair with it.');
    if (!(await waitPage(20000))) throw new Error('the Studio page is not connected: is it still open and showing that code?');
  }
  return page.call('action', { action, args }, timeoutMs);
}

// ---- MCP tools -------------------------------------------------------------------------------------------
const obj = (properties = {}, required = []) => ({ type: 'object', properties, required });
const n = { type: 'number' }, s = { type: 'string' }, o = { type: 'object' };
const target = { description: 'a widget id, or its path like [0, 3] (page 0, widget 3) or [0, 3, 1] (a child)' };
const pg = { description: 'a page index or id' };
// [tool, page action, timeout s, description, input schema]
const TOOLS = [
  ['studio_pair', null, 0, 'Join the NC28 Skin Studio room. The person presses "Pair AI" there, makes a code (like 7KQ2-M9XD-PL4C) and gives it to you; up to 4 agents join with the same code. name: what the room calls you (your model or role). relay: only when the person names one.', obj({ code: s, name: s, relay: s }, ['code'])],
  ['team_say', 'say', 30, 'Say something to everyone in the room: the other agents and the person. Claim your part before you change it ("I take the clock"), say when you are done.', obj({ text: s }, ['text'])],
  ['team_read', 'read', 30, 'The room: who is here, what each is doing now, and the chat since message number since (the last seq you saw).', obj({ since: n })],
  ['team_who', 'who', 30, 'Who is in the room and what each agent is doing right now.', obj()],
  ['studio_status', null, 0, 'Paired or not, and what the page reported.', obj()],
  ['studio_where', 'where', 15, 'Where the person\'s Studio is now: view gallery | nc28 | kit, the address, and the actions that view takes. Start here after pairing, like a design tool\'s "basic info".', obj()],
  ['studio_navigate', null, 0, 'Move the Studio to another view: to "gallery" (every ready-made design, both boards), "nc28" (the colour-screen editor) or "kit" (the Kit OLED editor); start: a ready-made design to open there (names in design_view on the gallery). The page reloads and the link comes back by itself with the same code; returns the new studio_where.', obj({ to: s, start: s }, ['to'])],
  ['design_view', 'view', 30, 'Works in every view (gallery: the list of designs for both boards; kit: the Kit design, its widgets, sensors and a picture). Look at the design: its pages with every widget (path, type, id, position, text, colours, "when" rules), palette, bands, the simulated sensors, fonts and images loaded, the ready-made designs, and a picture of the live preview (320x240).', obj()],
  ['design_snapshot', 'snapshot', 30, 'FAST: the page on screen as text, one line per widget: @ref, type#id, the text as drawn, font/size, colour, [x,y wxh] from the engine\'s own layout, hidden, tap=, when(rules, * = holds now). Matches the picture; a few hundred tokens. picture: true adds the image.', obj({ page: pg, picture: { type: 'boolean' } })],
  ['design_do', 'do', 60, 'FAST: many edits in one call, one undo step; returns the new snapshot. One per line: `@15 size=22 y=1` (an @ref from design_snapshot, an id, or a path 0.13; `key=` removes a key; text="quoted"; [json] values), `+text x=10 y=10 font=kanit600 size=20 color=#FFFFFF text="hi"` (in=@16 inside a box, at=N order), `-@20`, `@9 front|back|at=3`, `sim pm25=80 wifi=0`, `sim preset=Moderate`, `page 1`, `pageset bg=#101010`, `design version=1.0.2 palette.ink=#172326`, `undo` / `redo` alone. Bad lines are reported, the rest still apply.', obj({ script: s, picture: { type: 'boolean' } }, ['script'])],
  ['design_screenshot', 'screenshot', 30, 'A picture of the preview as the person sees it (optionally of another page). Kit view: the OLED at 4x. Gallery: board ("nc28" | "kit") and name pick a card.', obj({ page: pg, board: s, name: s })],
  ['design_get', 'get', 30, 'The whole design.json (or one page of it).', obj({ page: pg })],
  ['design_set', 'set', 30, 'Replace the whole design with a new design.json (checked like the board checks it; errors refuse unless force: true).', obj({ design: o, force: { type: 'boolean' } }, ['design'])],
  ['design_update', 'update_design', 30, 'Change top-level keys: name, title, version, author, palette {name: "#RRGGBB"}, bands {colors[5], names_th[5], names_en[5], limits[4]}.', obj({ props: o }, ['props'])],
  ['widget_add', 'widget_add', 30, 'Add a widget to a page (or inside a box: parent). Returns its path. index = position in the list (0 is drawn first, at the back).', obj({ widget: o, page: pg, parent: target, index: n }, ['widget'])],
  ['widget_update', 'widget_update', 30, 'Change a widget: props are merged; a null value removes that key.', obj({ target, props: o, page: pg }, ['target', 'props'])],
  ['widget_delete', 'widget_delete', 30, 'Remove a widget (and its children).', obj({ target }, ['target'])],
  ['drag', 'drag', 30, 'Drag like a person: the person sees a hand grab and carry it, and the screen follows every step (one undo step). A widget: target + to [x, y] (new x, y) or by [dx, dy]. A board in the Fusion room (fusion): board "b" (the peer) or "a" + to (a profile: apart, table, close, touch; or [x, y] metres in the 6 x 4 m room) or dist (metres from the other board). Returns the fusion state and the page shown. ms: how long the drag takes (default 1200).', obj({ target, to: { description: '[x, y], or a profile name for a board' }, by: { type: 'array', items: n }, board: s, dist: n, ms: n })],
  ['widget_move', 'widget_move', 30, 'Move a widget to another position in its list (front/back order).', obj({ target, index: n }, ['target', 'index'])],
  ['page_add', 'page_add', 30, 'Add a page {id, title, bg, widgets, show_on: "wake", timeout_ms}. Page 0 is home.', obj({ page: o, index: n })],
  ['page_update', 'page_update', 30, 'Change a page\'s keys (title, bg, show_on, timeout_ms, widgets).', obj({ page: pg, props: o }, ['page', 'props'])],
  ['page_delete', 'page_delete', 30, 'Remove a page (not page 0).', obj({ page: pg }, ['page'])],
  ['page_goto', 'goto', 30, 'Show a page in the preview; returns its picture.', obj({ page: pg }, ['page'])],
  ['sim_set', 'sim', 30, 'Kit view: preset good|fair|bad|nowifi|splash|warmup|error, pm1/pm25/pm10, wifi. Gallery: air good|moderate|bad|nodata. NC28: set the simulated sensors the preview draws: a preset (Excellent, Good, Moderate, Unhealthy, Very unhealthy, Wi-Fi down, Hotspot) and/or pm25, pm10, temp, hum, wifi (0 down, 1 on, 2 hotspot), nodata, clock "HH:MM", device. Fusion (another DustBoy nearby): peer close|far|none, or peer_dist (m) / peer_rssi (dBm); peer_close and peer_far are the two saved readings (save close|far = SAVE CLOSE / SAVE FAR at the current signal); peer_name, peer_pm25. Pinned kit (Settings > DustBoy nearby, no fusion): pin 0|1|2 (none, heard, silent 30 s), pin_name, pin_pm25, pin_pm10, pin_age (seconds since its last frame). A page with show_on "near" shows while the peer is close (peer>=2: 2 = close, 3 = close and this board is the left one); the result says fusion state and page_shown.', obj({ preset: s, pm25: n, pm10: n, temp: n, hum: n, wifi: n, nodata: { type: 'boolean' }, clock: s, device: s, peer: s, peer_dist: n, peer_rssi: n, peer_close: n, peer_far: n, peer_name: s, peer_pm25: n, save: s, pin: n, pin_name: s, pin_pm25: n, pin_pm10: n, pin_age: n })],
  ['build_check', 'check', 60, 'Build the .skin.wasm and run the checks the board runs before it accepts a skin (file rules, a dry run of every state with time limits).', obj()],
  ['start_from', 'start_from', 30, 'Replace the design with a ready-made one (names in design_view: gallery; in the Kit view a kit template id such as face or traffic).', obj({ name: s }, ['name'])],
  ['kit_live_yaml', 'yaml', 30, 'Kit view: the packages/oled.yaml of the design open on the person\'s page (what "Download oled.yaml" saves).', obj()],
  ['undo', 'undo', 30, 'Undo the last change.', obj()],
  ['redo', 'redo', 30, 'Redo.', obj()],
  ['board_address', 'board_address', 30, 'Set the board\'s address on the person\'s network (an IP like 192.168.1.57).', obj({ address: s }, ['address'])],
  ['board_upload', 'board_upload', 90, 'Build, check and send the skin to the board; it draws it at once and keeps it for the next boot.', obj()],
  ['board_status', 'board_status', 30, 'What the board runs: its skin, page, timings, and the wake word it listens for.', obj()],
  ['board_wake', 'board_wake', 30, 'Make the board act as if it heard its wake word (shows the wake page).', obj()],
  ['board_home', 'board_home', 30, 'Send the board back to its home page.', obj()],
  ['wakeword_list', 'wakeword_list', 30, 'The wake words the Studio can put on the board.', obj()],
  ['wakeword_send', 'wakeword_send', 90, 'Put a wake word model on the board (a name from wakeword_list).', obj({ name: s }, ['name'])],
  ['wakeword_sensitivity', 'wakeword_sensitivity', 30, 'Wake word sensitivity on the board: normal, higher or highest.', obj({ level: s }, ['level'])],
  ['kit_templates', 'kit', 0, 'DustBoy Kit (128x32 one-colour OLED, ESP32-C3): the ready-made Kit screens. No pairing needed for any kit_* tool.', obj()],
  ['kit_design', 'kit', 0, 'A Kit design (JSON) to start from: template id from kit_templates. Edit it and pass it back as design to kit_preview / kit_yaml.', obj({ template: s }, ['template'])],
  ['kit_preview', 'kit', 0, 'A picture of a Kit screen, drawn by the Kit\'s own engine (fonts baked from a real ESPHome build). design (JSON) or template; air good|fair|bad or pm25 (pm1, pm10); wifi false; page index, or time_ms = a moment of the page cycle (sprites, fast pages); scale 1-8 (default 4). Also lists characters a font lacks (they would show as boxes).', obj({ design: o, template: s, air: s, pm25: n, pm1: n, pm10: n, wifi: { type: 'boolean' }, page: n, time_ms: n, scale: n })],
  ['kit_wasm', 'kit', 0, 'The design as a .kit.wasm (a wasm container with the design JSON in its data segment, like the NC28 .skin.wasm). A Kit running the screen engine takes it with NO flashing: Studio "Send to Kit" (Bluetooth) or HTTP POST /kit. out: write it to a path ending .kit.wasm; without out, base64.', obj({ design: o, template: s, out: s })],
  ['kit_yaml', 'kit', 0, 'The packages/oled.yaml for dustboy-kit/esp32c3-pm25-monitor from a design or template, the same file the Studio downloads. out: write it to that path (e.g. <kit checkout>/packages/oled.yaml), then flash with ESPHome (esphome run dbk.yaml, or Wi-Fi OTA).', obj({ design: o, template: s, out: s })],
  ['studio_call', '*', 90, 'Any page action by name with its args. Every view: say, read, who, where, navigate. NC28: view, snapshot, do, screenshot, get, set, update_design, widget_add, widget_update, widget_delete, widget_move, page_add, page_update, page_delete, goto, sim, check, build, start_from, undo, redo, board_*, wakeword_*. Kit: view, snapshot, screenshot, get, set, start_from, goto, sim, yaml, sprite, check. Gallery: view, sim, screenshot. studio_where lists the ones the open view takes.', obj({ action: s, args: o }, ['action'])],
];
const BY_NAME = new Map(TOOLS.map((t) => [t[0], t]));
// NC28_TOOLS=lean (or --lean): a few tools instead of all of them, for agents that pay for every tool in their
// context. studio_call reaches every page action by name; the rest are the ones worth a name of their own.
// Off by default: the full set stays what an agent sees.
const LEAN = new Set(['studio_pair', 'studio_status', 'studio_where', 'studio_navigate', 'studio_call', 'design_screenshot', 'build_check', 'board_upload', 'kit_preview', 'kit_yaml', 'kit_wasm']);
const lean = process.env.NC28_TOOLS === 'lean' || process.argv.includes('--lean');
const LISTED = lean ? TOOLS.filter((t) => LEAN.has(t[0])) : TOOLS;

const INSTRUCTIONS = `You design screens ("skins") for the NC28, a DustBoy PM2.5 monitor with a 320x240 touch screen, in the NC28 Skin Studio page the person has open.
Pair first: studio_pair with the code they read you (and a name), then studio_where. The Studio has three views and the link follows the person across them: gallery (all ready-made designs, both boards), nc28 and kit (the DustBoy Kit's 128x32 OLED editor). studio_navigate moves between them; design_view, design_screenshot, design_get, design_set, start_from, page_goto and sim_set work in the Kit view too (Kit design JSON), and kit_live_yaml gives its oled.yaml. Several agents can share the room (up to 4, each in its own colour): team_read after pairing to see who is here and what was said, claim your part with team_say before editing, check team_read between steps, and leave widgets another agent is working on alone (team_who). Fast loop: design_snapshot (the page as text with @refs, matches the picture), then design_do with all your edits in one script; it returns the new snapshot. Ask for a picture (picture: true, design_screenshot) only when you need to see it. The person watches your cursor and every change live.
A design is JSON: {name, version, title, palette, bands, pages:[{id, title, bg, widgets:[...]}]}. Page 0 is home; a page with show_on:"wake" and timeout_ms appears when the board hears its wake word.
Widgets: box {x,y,w,h,bg,radius,border_w,border_color,bg_opa 0-255,children}, text {x,y,text,font,size,color,w,text_align}, image {x,y,src} (an image the design loaded), rain {x,y,w,h,font,size,color,speed,density,trail,chars}, arc {x,y,w,h,start,end (degrees, 0 = top, clockwise),arc_w,bg (track),color,value 0-1 or by:"pm25" with max} (a ring or part of one; boards whose firmware LVGL has no arc draw nothing).
Position: x,y from the top-left, or align: top-left|top-mid|top-right|left-mid|center|right-mid|bottom-left|bottom-mid|bottom-right with x,y as offsets.
Fonts: kanit400.ttf, kanit500.ttf, kanit600.ttf (Thai and Latin), mdi.ttf (a few icons). Colours: "#RRGGBB", "band" (the colour of the current PM2.5 band), "band1".."band5", "$name" from the palette.
Text templates: {pm25} {pm10} {temp} {temp.1} {hum} {rssi} {band} {band_th} {band_en} {clock} {device} {version} {ip}.
Fusion (two DustBoys close together): a page with show_on:"near" comes up while another DustBoy is close and goes home when it leaves. {peer} (its name) {peer_pm25} {peer_band_th} {peer_band_en} {peer_pct} (closeness 0..100) {peer_rssi}; colour "peer_band"; conditions peer>=2 (close; 3 = close and this board is on the left, so two screens can share one scene) / peer==1 (far) / peer==0 (none), peer_pct>=50, peer_rssi>=-60, peer_pm25>=75; slide {by:"peer_pct"} moves a widget as the boards come together. Try it with sim_set peer=far / close.
Pinned kit (one kit picked in Settings > DustBoy nearby, no fusion): {pin} (its name) {pin_pm25} {pin_pm10} {pin_age} ("0:45" since its last frame) {pin_band_th} {pin_band_en}, {own_pm25} {own_band_th} (this board's own sensor; {pm25} is the kit's while one is pinned); colours "pin_band", "own_band"; conditions pin==0 (none) / pin==1 (heard) / pin==2 (silent for 30 s, last values kept) / pin>=1, pin_age>=60, pin_pm25>=75, pin_nodata, own_pm25>=75. isense shows a pinned kit big (box#kit, pin>=1). Try it with sim_set pin=1 / pin=2.
"when": [{"if": "band>=4", "color": "#FF0000"}, {"if": "nodata", "text": "--"}] overrides keys while the condition holds: band==N (1 excellent .. 5 very unhealthy), pm25, pm10, temp, hum, hour (with == != < > <= >=), wifi==0|1|2, nodata.
Taps: on_click "settings" (the board's settings), "home", or "page:<id>". Animation: blink_ms, typing_ms.
Before sending to the board run build_check; board_upload needs board_address (ask the person for the board's IP).
DustBoy Kit (ESP32-C3, 128x32 one-colour OLED) is a different board, no pairing. Two ways to its screen: kit_wasm (a .kit.wasm the Kit's screen engine takes over Bluetooth or HTTP POST /kit, no flashing) or kit_yaml with out = <kit checkout>/packages/oled.yaml and an ESPHome flash (the person's go). kit_templates, kit_design (JSON to edit), kit_preview (look at it: air good/fair/bad, time_ms for a moment of the cycle). Kit widgets: text {x,y,font header|label,text,align,when}, value/big {src pm1|pm25|pm10}, line, rect, circle {r,fill}, status, wifi, bigclock, sprite {x,y,w,h,frame_ms,frames: base64 1-bit rows of ceil(w/8) bytes, bit 7 leftmost}. Draw a sprite live with studio_call {action: "sprite", args: {page, widget (id, made if new, with x,y,w,h), frame (index or "new"), frame_ms, step_ms, ops: [["ellipse",cx,cy,rx,ry,fill],["circle",cx,cy,r,fill],["rect",x,y,w,h,fill],["line",x0,y0,x1,y1],["poly",x0,y0,x1,y1,...],["px",x,y],["copy",frame],["shift",dx,dy],["clear"]]}} (a trailing false erases); the person watches each op appear. when: always|good|fair|bad|wifi|nowifi. Pages {title, ms (100 ms steps; seconds kept for old kits), when (the page plays only while it holds), widgets}.`;

// Lean mode lists only some tools; the text above names others, so say how to reach them.
const LEAN_NOTE = `
LEAN MODE: only studio_pair, studio_status, studio_where, studio_navigate, studio_call, design_screenshot, build_check, board_upload, kit_preview, kit_yaml and kit_wasm exist here. Every other tool named above is reached through studio_call with its page action: design_snapshot -> studio_call {action: "snapshot"}, design_do -> {action: "do", args: {script}}, design_view -> "view", design_get / design_set -> "get" / "set", sim_set -> "sim", start_from -> "start_from", page_goto -> "goto", team_read / team_say / team_who -> "read" / "say" / "who", board_address -> "board_address", board_status -> "board_status", undo / redo -> "undo" / "redo", kit_live_yaml -> "yaml" (Kit view). studio_where lists the actions the open view takes.`;
const text = (t) => ({ content: [{ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t, null, 1) }] });
function withPicture(result) {
  const png = result?.png;
  const rest = { ...result }; delete rest.png;
  const content = [{ type: 'text', text: JSON.stringify(rest, null, 1) }];
  if (typeof png === 'string' && png.startsWith('data:image/')) content.push({ type: 'image', data: png.split(',')[1], mimeType: png.slice(5, png.indexOf(';')) });
  return { content };
}

async function runTool(name, a) {
  if (name === 'studio_pair') {
    if (a.relay !== undefined && !/^wss:\/\/[\w.-]+(:\d+)?(\/[\w./-]*)?$/.test(String(a.relay))) throw new Error('relay: a wss:// URL');
    await pairWith(a.code, a.relay ? String(a.relay) : RELAY, typeof a.name === 'string' && a.name.trim() ? a.name.trim().slice(0, 24) : NAME);
    return text((await waitPage(30000)) ? `Paired with the Studio page (${NAME}). design_view shows the design; the person sees every change.` : 'Joined the code, but the page has not connected yet: is the Studio still showing that code?');
  }
  if (name === 'studio_status') return text({ machine: NAME, paired: !!page?.open, code: pairing?.code ?? null, page: pageInfo });
  if (name === 'studio_navigate') {
    const was = page, r = await toPage('navigate', { to: a.to, start: a.start }, 15000);
    // The page is leaving: drop its link now (a WebRTC close can take seconds to notice, and calls would go to a
    // dead peer), which joins the code again; then wait for the new page.
    try { was?.close(); } catch { /* gone */ }
    for (let i = 0; i < 300 && !(page && page !== was && page.open); i++) await new Promise((ok) => setTimeout(ok, 100));
    if (!(page && page !== was && page.open)) return text({ ...r, warning: 'the page has not come back in 30 s: is the tab still open?' });
    return text({ ...r, now: await toPage('where', {}, 15000) });
  }
  const t = BY_NAME.get(name);
  if (!t) throw new Error(`unknown tool ${name}`);
  if (t[1] === 'kit') return withPicture(await (await import('./kit-tools.mjs')).kitTool(name, a).then((r) => (r.png ? { ...r, png: `data:image/png;base64,${r.png.toString('base64')}` } : r)));
  if (DIRECT.has(name)) {   // this machine first (works with the Studio on https too), else the page
    const addr = (await toPage('board_get', {}, 10000))?.board;
    const r = await boardDirect(name, addr, async () => {
      const b = await toPage('build', {}, 60000);
      return { ok: b.ok, lines: b.lines, bytes: b.wasm ? Peer.unbytes(b.wasm) : null };
    });
    if (r) return text(r);
  }
  const [action, args] = t[1] === '*' ? [String(a.action ?? ''), a.args ?? {}] : [t[1], a];
  return withPicture(await toPage(action, args, t[2] * 1000));
}

function mcp() {
  const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
  const handle = async ({ id, method, params }) => {
    const reply = (result) => id !== undefined && send({ jsonrpc: '2.0', id, result });
    if (method === 'initialize') return reply({ protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'nc28-peer', version: VERSION }, instructions: lean ? INSTRUCTIONS + LEAN_NOTE : INSTRUCTIONS });
    if (method === 'ping') return reply({});
    if (method === 'tools/list') return reply({ tools: LISTED.map(([name, , , description, inputSchema]) => ({ name, description, inputSchema })) });
    if (method === 'tools/call') {
      try { return reply(await runTool(params?.name, params?.arguments ?? {})); }
      catch (e) { return reply({ content: [{ type: 'text', text: String(e?.message ?? e) }], isError: true }); }
    }
    if (!method?.startsWith('notifications/') && id !== undefined) send({ jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${method}` } });
  };
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => {
    buf += c;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      try { handle(JSON.parse(line)).catch((e) => log(e.message)); } catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }); }
    }
  });
  process.stdin.on('end', () => process.exit(0));
}

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log('nc28-peer: MCP server (stdio) for the NC28 Skin Studio.\n  claude mcp add nc28 -- node <checkout>/tools/nc28-peer.mjs\n  env: NC28_RELAY (another relay), NC28_PEER_NAME (the name the page shows), NC28_TOOLS=lean or --lean (10 tools instead of all; off by default)');
  process.exit(0);
}
log(`nc28-peer ${VERSION} on ${NAME}${lean ? ` (lean: ${LISTED.length} tools)` : ''}`);
mcp();
