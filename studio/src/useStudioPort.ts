// The Studio as lib/aiActions sees it: getters read the latest render, so a value read after a change is fresh.
import { useRef } from "react";
import type { Port } from "./lib/aiActions";
import { KIND } from "./lib/skinfile";
import type { Studio } from "./useStudio";

/** the Studio as the actions see it: getters read the latest render, so a value read after a change is fresh */
export function useStudioPort(s: Studio): Port {
  const cur = useRef(s);
  cur.current = s;
  const port = useRef<Port | null>(null);
  port.current ??= {
    design: () => cur.current.design, setDesign: (u) => cur.current.setDesign(u),
    page: () => cur.current.page, setPage: (i) => cur.current.setPage(i),
    sim: () => cur.current.sim, setSim: (u) => cur.current.setSim(u),
    shot: () => cur.current.canvas.current?.toDataURL("image/png") ?? null,
    engine: () => cur.current.status, geom: () => cur.current.geom,
    device: () => cur.current.device, setDevice: (v) => cur.current.setDevice(v),
    check: () => cur.current.check(), upload: () => cur.current.upload(), build: () => cur.current.build(),
    startFrom: (name) => cur.current.startFrom(name, false), gallery: () => cur.current.gallery,
    undo: () => cur.current.undo(), redo: () => cur.current.redo(),
    fonts: () => cur.current.assets.filter((a) => a.kind === KIND.FONT).map((a) => a.name),
    images: () => cur.current.assets.filter((a) => a.kind === KIND.IMAGE).map((a) => a.name),
  };
  return port.current;
}
