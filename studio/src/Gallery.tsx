// Gallery: every ready-made design, drawn live by the same engines the Studio uses (the NC28's
// LVGL engine in a sandboxed worker, the Kit's OLED engine from its display lambda). Pick one and
// it opens in the Studio as your starting point.
import { VersionLine } from "./Version";
import { useEffect, useMemo, useRef, useState } from "react";
import { SkinHost, type SimState } from "./lib/host";
import { KIT_H, KIT_W, type KitDesign } from "./kit/model";
import { KIT_TEMPLATES } from "./kit/templates";
import { kitLambda, pageStarts } from "./kit/codegen";
import { compile, renderKit, type KitState } from "./kit/run";
import { bundleOf, frameURL, engineModule } from "./lib/thumbs";
import { usePeerLink } from "./usePeerLink";
import PairPanel from "./PairPanel";
import type { Port } from "./lib/aiActions";
import { BOARDS, forBoard } from "./lib/boards";

/** a Kit template drawn as a PNG (4x), for an agent's screenshot */
function kitPng(d: KitDesign, st: KitState, page = 0): string {
  const { starts, total } = pageStarts(d), px = renderKit(compile(kitLambda(d), st.device), st, starts[page] ?? 0, total);
  const k = 4, c = document.createElement("canvas"); c.width = KIT_W * k; c.height = KIT_H * k;
  const x = c.getContext("2d")!;
  for (let i = 0; i < px.length; i++) { x.fillStyle = px[i] ? "rgb(190,232,255)" : "rgb(8,12,18)"; x.fillRect((i % KIT_W) * k, Math.floor(i / KIT_W) * k, k, k); }
  return c.toDataURL("image/png");
}

const ROOT = new URL("../../", location.href);
type Entry = { name: string; title: string; desc: string; tags: string[]; pages: number; board?: string };
type Air = "good" | "moderate" | "bad" | "nodata";

const AIR: { id: Air; label: string; nc: Partial<SimState>; kit: Partial<KitState> }[] = [
  { id: "good", label: "Good air", nc: { pm25: 12, pm10: 19, temp: 29.4, hum: 62, nodata: false }, kit: { pm1: 6, pm25: 12, pm10: 18, phase: "running" } },
  { id: "moderate", label: "Moderate", nc: { pm25: 33, pm10: 46, temp: 31, hum: 65, nodata: false }, kit: { pm1: 21, pm25: 38, pm10: 55, phase: "running" } },
  { id: "bad", label: "Very unhealthy", nc: { pm25: 112, pm10: 157, temp: 35.2, hum: 38, nodata: false }, kit: { pm1: 60, pm25: 112, pm10: 157, phase: "running" } },
  { id: "nodata", label: "No reading yet", nc: { nodata: true }, kit: { phase: "warmup" } },
];
const BASE_SIM: SimState = { pm25: 33, pm10: 46, temp: 31, hum: 65, wifi: 1, countdown: 42, clock: "", device: "NC-901", nodata: false };
const BASE_KIT: KitState = { pm1: 21, pm25: 38, pm10: 55, wifi: true, mqtt: true, hh: 0, mm: 0, device: "DBK-01", phase: "running", wifiDownS: 0 };

const nowClock = () => { const d = new Date(); return { hh: d.getHours(), mm: d.getMinutes(), s: `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` }; };
// Send to board: the board downloads skins/<name>.skin.wasm from this site itself and checks its
// sha256. An https page cannot call a board on the local network, so this opens the board's own
// install page (http://<board>/skin/install), which asks before it changes anything.
function sendToBoard(name: string, title: string, sha?: string) {
  const last = localStorage.getItem("nc28.device") || "";
  const addr = prompt(`Send "${title}" to which board? (its address on your Wi-Fi, e.g. 192.168.1.57)`, last)?.trim();
  if (!addr) return;
  if (!/^[\w.-]+(:\d+)?$/.test(addr)) { alert("That does not look like a board address."); return; }
  localStorage.setItem("nc28.device", addr);
  const q = new URLSearchParams({ name: title, path: `skins/${name}.skin.wasm` });
  if (sha) q.set("sha256", sha);
  window.open(`http://${addr}/skin/install?${q}`, "_blank", "noopener");
}

// Repositories (like Home Assistant's custom repositories): the board keeps a list of GitHub repositories
// whose designs show up in its Skins list. The board's own page (http://<board>/skin/repos) adds and
// removes them and asks before it adds one.
function openBoardRepos() {
  const last = localStorage.getItem("nc28.device") || "";
  const addr = prompt("Open the repositories of which board? (its address on your Wi-Fi, e.g. 192.168.1.57)", last)?.trim();
  if (!addr) return;
  if (!/^[\w.-]+(:\d+)?$/.test(addr)) { alert("That does not look like a board address."); return; }
  localStorage.setItem("nc28.device", addr);
  window.open(`http://${addr}/skin/repos`, "_blank", "noopener");
}

const open = (board: string, name: string) => {
  localStorage.setItem("dustboy.board", board);
  location.href = `?board=${board}&start=${encodeURIComponent(name)}`;
};

// ------------------------------------------------------------------ NC28: one sandboxed engine, one design at a time (lib/thumbs.ts)
function useNc28Thumbs(list: Entry[], air: Air) {
  const [thumbs, setThumbs] = useState<Record<string, string[]>>({});
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!list.length) return;
    let stop = false;
    const host = new SkinHost();
    (async () => {
      try {
        const mod = await engineModule();
        const sim: SimState = { ...BASE_SIM, ...AIR.find((a) => a.id === air)!.nc, clock: nowClock().s };
        for (const e of list) {
          if (stop) return;
          try {
            await host.load(mod, null, await bundleOf(e.name));
            host.setSim(sim);
            const out: string[] = [];
            for (let i = 0; i < e.pages; i++) {
              host.page(i);
              await host.tick(50, false, false);              // dt > refresh period, or LVGL does not redraw the new page
              const r = await host.tick(50, true, false);
              if (r.f) out.push(frameURL(r.f));
            }
            if (!stop) setThumbs((t) => ({ ...t, [e.name]: out }));
          } catch (x) { if (!stop) setErr(`${e.name}: ${(x as Error).message}`); }
        }
      } catch (x) { if (!stop) setErr(`could not load the engine: ${(x as Error).message}`); }
      finally { host.kill(); }
    })();
    return () => { stop = true; host.kill(); };
  }, [list, air]);
  return { thumbs, err };
}

// ------------------------------------------------------------------ cards
function Pager({ n, i, set }: { n: number; i: number; set: (i: number) => void }) {
  if (n < 2) return <span className="text-[11px] text-faint">1 page</span>;
  return (
    <div className="flex items-center gap-1" role="group" aria-label="pages">
      {Array.from({ length: n }, (_, k) =>
        <button key={k} title={`page ${k + 1}`} aria-label={`page ${k + 1}`} onClick={(e) => { e.stopPropagation(); set(k); }}
          className={`h-1.5 rounded-full transition-all ${k === i ? "w-5 bg-ok" : "w-1.5 bg-line-strong hover:bg-mute"}`} />)}
      <span className="ml-1 text-[11px] text-faint">{n} pages</span>
    </div>
  );
}

function Card({ title, desc, tags, screen, pages, page, setPage, onOpen, onSend }: {
  title: string; desc: string; tags: string[]; screen: React.ReactNode; pages: number; page: number; setPage: (i: number) => void; onOpen: () => void; onSend?: () => void;
}) {
  return (
    <article className="group flex flex-col overflow-hidden rounded-xl border border-line bg-panel transition-colors hover:border-line-strong">
      <button onClick={onOpen} className="block bg-well p-4" title={`Open "${title}" in the Studio`}>{screen}</button>
      <div className="flex flex-1 flex-col gap-2 p-4 pt-3">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="text-[15px] font-semibold leading-tight">{title}</h3>
          <Pager n={pages} i={page} set={setPage} />
        </div>
        <p className="text-[13px] leading-snug text-mute">{desc}</p>
        <div className="mt-auto flex items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap gap-1">{tags.map((t) => <span key={t} className="rounded-full border border-line px-2 py-px text-[11px] text-faint">{t}</span>)}</div>
          <div className="flex shrink-0 gap-1.5">
            {onSend && <button onClick={onSend} title="The board downloads this design from this site and checks it" className="h-7 rounded-md border border-line px-2.5 text-[12px] text-mute hover:border-line-strong hover:text-ink">Send to board</button>}
            <button onClick={onOpen} className="h-7 rounded-md border border-ok/50 bg-ok/10 px-3 text-[12px] font-medium text-ok hover:bg-ok/20">Open in Studio</button>
          </div>
        </div>
      </div>
    </article>
  );
}

function Nc28Card({ e, urls, sha }: { e: Entry; urls?: string[]; sha?: string }) {
  const [page, setPage] = useState(0);
  const src = urls?.[Math.min(page, urls.length - 1)];
  const screen = (
    <div className="mx-auto w-full max-w-[320px] rounded-[14px] border-[6px] border-[#050607] bg-[#050607] shadow-[0_8px_24px_-12px_rgba(0,0,0,.6)]">
      {src ? <img src={src} width={320} height={240} alt={`${e.title}, page ${page + 1}`} className="block aspect-[4/3] w-full rounded-[4px]" />
        : <div className="grid aspect-[4/3] w-full place-items-center rounded-[4px] bg-ground text-[12px] text-faint">drawing…</div>}
    </div>
  );
  return <Card title={e.title} desc={e.desc} tags={e.tags} pages={e.pages} page={page} setPage={setPage} screen={screen} onOpen={() => open("nc28", e.name)} onSend={() => sendToBoard(e.name, e.title, sha)} />;
}

function KitScreen({ d, st, page }: { d: KitDesign; st: KitState; page: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const run = useMemo(() => { try { return compile(kitLambda(d), st.device); } catch { return null; } }, [d, st.device]);
  useEffect(() => {
    const c = ref.current; if (!c || !run) return;
    const { starts, total } = pageStarts(d);
    let px: Uint8Array;
    try { px = renderKit(run, st, starts[page] ?? 0, total); } catch { return; }
    const ctx = c.getContext("2d")!, img = ctx.createImageData(KIT_W, KIT_H);
    for (let i = 0; i < px.length; i++) {
      const on = px[i] ? 1 : 0;
      img.data[i * 4] = on ? 190 : 8; img.data[i * 4 + 1] = on ? 232 : 12; img.data[i * 4 + 2] = on ? 255 : 18; img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, [run, st, page, d]);
  return (
    <div className="mx-auto w-full max-w-[320px] rounded-[10px] border border-[#2a3036] bg-[#0c1014] p-3 shadow-[0_8px_24px_-12px_rgba(0,0,0,.6)]">
      <canvas ref={ref} width={KIT_W} height={KIT_H} className="block aspect-[4/1] w-full [image-rendering:pixelated]" aria-label="OLED preview" />
    </div>
  );
}

function KitCard({ t, st }: { t: (typeof KIT_TEMPLATES)[number]; st: KitState }) {
  const d = useMemo(() => t.make(), [t]);
  const [page, setPage] = useState(0);
  return <Card title={t.label} desc={t.desc} tags={t.tags} pages={d.pages.length} page={page} setPage={setPage}
    screen={<KitScreen d={d} st={st} page={page} />} onOpen={() => open("kit", t.id)} />;
}

// ------------------------------------------------------------------ page
export default function Gallery() {
  useEffect(() => { document.documentElement.dataset.theme = localStorage.getItem("nc28.theme") || "graphite"; document.title = "Gallery · DustBoy Skin Studio"; }, []);
  const [list, setList] = useState<Entry[]>([]);
  const [all, setAll] = useState<Entry[]>([]);   // every design, other boards' too
  const [air, setAir] = useState<Air>("good");
  const [loadErr, setLoadErr] = useState("");
  useEffect(() => {
    fetch(new URL("designs/index.json", ROOT)).then((r) => r.json()).then((l: Entry[]) => { setAll(l); setList(l.filter(forBoard)); }).catch((e) => setLoadErr(String(e)));
  }, []);
  const { thumbs, err } = useNc28Thumbs(list, air);
  const [shas, setShas] = useState<Record<string, string>>({});   // published by the site build (skins/index.json)
  useEffect(() => {
    fetch(new URL("skins/index.json", ROOT)).then((r) => (r.ok ? r.json() : [])).then((l: { name: string; sha256: string }[]) =>
      setShas(Object.fromEntries(l.map((x) => [x.name, x.sha256])))).catch(() => {});
  }, []);
  const kitState = useMemo<KitState>(() => { const c = nowClock(); return { ...BASE_KIT, hh: c.hh, mm: c.mm, ...AIR.find((a) => a.id === air)!.kit }; }, [air]);

  // the AI link (same room and code as the Studio views): look at the gallery, change the air, open a design
  const now = useRef({ list, air, kitState, thumbs }); now.current = { list, air, kitState, thumbs };
  const actions = useMemo(() => ({
    async view() {
      const n = now.current;
      return { air: n.air, airs: AIR.map((a) => a.id), nc28: n.list.map(({ name, title, desc, pages }) => ({ name, title, desc, pages })),
        kit: KIT_TEMPLATES.map(({ id, label, desc, tags }) => ({ name: id, title: label, desc, tags })), next: "open {board, name} to start from one (navigate), screenshot {board, name} to look" };
    },
    async sim(a: Record<string, unknown>) { const v = String(a.air ?? a.preset ?? ""); if (!AIR.some((x) => x.id === v)) throw new Error(`air: ${AIR.map((x) => x.id).join(", ")}`); setAir(v as Air); return { air: v }; },
    async screenshot(a: Record<string, unknown>) {
      const n = now.current, name = String(a.name ?? "");
      if (a.board === "kit") { const t = KIT_TEMPLATES.find((x) => x.id === name); if (!t) throw new Error(`kit name: ${KIT_TEMPLATES.map((x) => x.id).join(", ")}`); return { board: "kit", name, air: n.air, png: kitPng(t.make(), n.kitState, Number(a.page ?? 0)) }; }
      const u = n.thumbs[name]?.[Number(a.page ?? 0)] ?? null;
      if (!u) throw new Error(n.thumbs[name] ? "that page has no picture yet" : `nc28 name: ${n.list.map((x) => x.name).join(", ")} (pictures appear as the gallery draws them)`);
      if (u.startsWith("data:")) return { board: "nc28", name, air: n.air, png: u };
      const b = await (await fetch(u)).blob();   // a blob: or file URL: hand the agent the picture itself
      const png = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(r.error); r.readAsDataURL(b); });
      return { board: "nc28", name, air: n.air, png };
    },
  }), []);
  const link = usePeerLink(null as unknown as Port, () => {}, actions as never, "dustboy-skin-studio-gallery");
  const [pairOpen, setPairOpen] = useState(false);
  useEffect(() => { if (link.agent) setPairOpen(false); }, [link.agent]);

  return (
    <div className="min-h-full">
      <PairPanel open={pairOpen} onClose={() => setPairOpen(false)} link={link} />
      <header className="sticky top-0 z-10 border-b border-line bg-panel/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
          <a href="?view=gallery" title="Home: the Gallery (your work in the Studio is saved)" className="whitespace-nowrap rounded text-[15px] font-semibold tracking-tight hover:text-ok">DustBoy Skin Studio</a>
          <span className="text-[13px] text-mute">Gallery</span>
          <div className="ml-auto flex items-center gap-2">
            <span className="text-[12px] text-faint">Show them with</span>
            <div className="inline-flex rounded-md border border-line p-0.5" role="radiogroup" aria-label="air quality shown">
              {AIR.map((a) => <button key={a.id} role="radio" aria-checked={air === a.id} onClick={() => setAir(a.id)}
                className={`h-6 rounded px-2.5 text-[12px] ${air === a.id ? "bg-raise text-ink ring-1 ring-line-strong" : "text-mute hover:text-ink"}`}>{a.label}</button>)}
            </div>
            <button onClick={() => setPairOpen(true)} className="ml-2 inline-flex h-7 items-center rounded-md border border-line bg-raise px-3 text-[12px] hover:border-line-strong">{link.code ? `AI · ${link.agents.length} paired` : "Pair AI"}</button>
            <a href="?" className="ml-2 inline-flex h-7 items-center rounded-md border border-line bg-raise px-3 text-[12px] hover:border-line-strong">Open the Studio</a>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1240px] px-5 pb-16">
        <section className="pt-8">
          <h1 className="text-[22px] font-semibold tracking-tight">Ready-made screens</h1>
          <p className="mt-1 max-w-[70ch] text-[14px] leading-relaxed text-mute">
            Each one is drawn here by the same engine as the board, with the air you pick above. Open one in the Studio, change anything, then send it to your board.
          </p>
          <p className="mt-2 max-w-[70ch] text-[13px] leading-relaxed text-faint">
            More designs live in repositories on GitHub. Add one to your board and its designs join the board's own Skins list (Settings, then Skins).{" "}
            <button onClick={openBoardRepos} className="underline decoration-line-strong underline-offset-2 hover:text-ink">Board repositories</button>
          </p>
        </section>

        <section className="pt-8" aria-labelledby="nc28-h">
          <div className="mb-4 flex items-baseline gap-3">
            <h2 id="nc28-h" className="text-[16px] font-semibold">DustBoy NC28</h2>
            <span className="text-[13px] text-faint">2.8" colour touch screen, 320×240 · {list.length} designs</span>
          </div>
          {(loadErr || err) && <p className="mb-3 text-[12px] text-bad">{loadErr || err}</p>}
          <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(290px,1fr))]">
            {list.map((e) => <Nc28Card key={e.name} e={e} urls={thumbs[e.name]} sha={shas[e.name]} />)}
          </div>
        </section>

        {BOARDS.filter((b) => b.studio === "skin" && b.id !== "nc28").map((b) => (
          <section key={b.id} className="pt-12" aria-labelledby={`${b.id}-h`}>
            <div className="mb-4 flex items-baseline gap-3">
              <h2 id={`${b.id}-h`} className="text-[16px] font-semibold">{b.name}</h2>
              <span className="text-[13px] text-faint">{b.screen.inches ? `${b.screen.inches}" ` : ""}colour screen, {b.screen.w}×{b.screen.h}{b.status ? ` · ${b.status}` : ""}</span>
            </div>
            {b.note && <p className="mb-3 max-w-[70ch] text-[13px] leading-relaxed text-faint">{b.note}</p>}
            <div className="flex flex-wrap gap-3">
              {all.filter((e) => e.board === b.id).map((e) => (
                <button key={e.name} onClick={() => open(b.id, e.name)} title={e.desc}
                  className="rounded-md border border-line bg-panel px-4 py-3 text-left hover:border-line-strong">
                  <span className="block text-[14px] font-semibold text-ink">{e.title}</span>
                  <span className="block max-w-[44ch] text-[12px] text-mute">{e.desc}</span>
                </button>))}
            </div>
          </section>))}

        <section className="pt-12" aria-labelledby="kit-h">
          <div className="mb-4 flex items-baseline gap-3">
            <h2 id="kit-h" className="text-[16px] font-semibold">DustBoy Kit</h2>
            <span className="text-[13px] text-faint">one-colour OLED, 128×32 · {KIT_TEMPLATES.length} screens · becomes ESPHome code</span>
          </div>
          <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(290px,1fr))]">
            {KIT_TEMPLATES.map((t) => <KitCard key={t.id} t={t} st={kitState} />)}
          </div>
        </section>
      </main>
      <footer className="mx-auto flex max-w-[1240px] items-center justify-between border-t border-line px-5 py-4 text-[11px] text-faint">
        <span>DustBoy Skin Studio</span><VersionLine />
      </footer>
    </div>
  );
}
