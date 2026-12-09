// The second board of a fusion: the same design running in its own engine, with the simulator mirrored.
// Its PM2.5 and name are the peer's; it hears THIS board as its peer, at the same distance. So dragging the
// peer close in the Fusion panel brings both screens into the fusion scene together, the way two real
// boards do (each one decides on its own from the signal it hears).
import { useEffect, useRef, useState } from "react";
import { SkinHost, type SimState } from "./lib/host";
import { PEER_DEFAULT } from "./lib/fusion";
import type { Engine } from "./usePreview";

export function twinSim(s: SimState): SimState {
  const p = s.peer ?? PEER_DEFAULT;
  return { ...s, pm25: p.pm25, pm10: Math.round(p.pm25 * 1.4), device: p.name, nodata: false,
    peer: { ...p, name: s.device || "NC28", pm25: s.pm25, left: true } };   // B sits left of A on the canvas
}

export default function TwinBoard({ engine, bundle, sim, zoom }: {
  engine: React.RefObject<Engine | null>; bundle: Uint8Array | Error | null; sim: SimState; zoom: number;
}) {
  const host = useRef(new SkinHost());
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState("starting…");
  const simRef = useRef(sim); simRef.current = sim;
  const busy = useRef(false);
  const [wait, setWait] = useState(0);   // the engine wasm may still be on its way: look again shortly

  useEffect(() => {
    if (!engine.current) { const r = setTimeout(() => setWait((k) => k + 1), 400); return () => clearTimeout(r); }
    if (!bundle || bundle instanceof Error) return;
    let gone = false;
    const t = setTimeout(async () => {
      try {
        host.current.onFail = (r) => setState(`stopped: ${r}`);
        await host.current.load(engine.current!.module, null, bundle);
        if (gone) return;
        host.current.setSim(twinSim(simRef.current));
        host.current.event(1);
        setState("running");
      } catch (e) { setState((e as Error).message); }
    }, 300);
    return () => { gone = true; clearTimeout(t); };
  }, [bundle, wait]);
  useEffect(() => { if (host.current.alive) host.current.setSim(twinSim(sim)); }, [sim]);
  useEffect(() => {
    const id = setInterval(async () => {
      if (document.hidden || busy.current || !host.current.alive) return;
      busy.current = true;
      try {
        const r = await host.current.tick(50, false, false);
        const g = canvas.current?.getContext("2d");
        if (r.f && g) g.putImageData(new ImageData(new Uint8ClampedArray(r.f.rgba), r.f.w, r.f.h), r.f.x, r.f.y);
      } catch { /* onFail */ } finally { busy.current = false; }
    }, 50);
    return () => clearInterval(id);
  }, []);
  useEffect(() => () => host.current.kill(), []);

  const t = twinSim(sim);
  return <div className="rounded-[10px] bg-well p-3 shadow-[0_10px_30px_-12px_rgb(0_0_0/0.7)]">
    <div style={{ width: 320 * zoom, height: 240 * zoom }}>
      <canvas ref={canvas} width={320} height={240} className="block size-full [image-rendering:pixelated]" />
    </div>
    <div className="num mt-2 flex justify-between gap-3 text-[11px] text-faint"><span>board B · {t.device} · PM2.5 {t.pm25}</span><span>{state}</span></div>
  </div>;
}
