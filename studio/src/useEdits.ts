// Edits from the canvas, the panels and the Flow stage: widgets, pages, the links between pages.
import type { Design, Widget } from "./lib/model";
import { KIND, type Asset } from "./lib/skinfile";
import { clone, freeId, getW, listAt, W, H, type Path } from "./lib/designTree";

type SetDesign = (u: Design | null | ((d: Design | null) => Design | null)) => void;

export function useEdits(s: {
  design: Design | null; setDesign: SetDesign; page: number; setPage: (i: number) => void;
  sel: Path | null; setSel: (p: Path | null) => void; assets: Asset[]; addLog: (s: string) => void;
}) {
  const { design, setDesign, page, setPage, sel, setSel, assets, addLog } = s;
  const update = (path: Path, patch: Record<string, unknown>) => setDesign((d) => {
    if (!d) return d;
    const n = clone(d), w = getW(n, path);
    if (!w) return d;
    for (const [k, v] of Object.entries(patch)) { if (v === undefined) delete w[k]; else w[k] = v; }
    return n;
  });
  const updatePage = (patch: Record<string, unknown>) => setDesign((d) => {
    if (!d) return d;
    const n = clone(d);
    for (const [k, v] of Object.entries(patch)) { if (v === undefined) delete n.pages[page][k]; else n.pages[page][k] = v; }
    return n;
  });
  const addWidget = (type: "box" | "text" | "image" | "rain") => {
    if (!design) return;
    const fonts = assets.filter((a) => a.kind === KIND.FONT).map((a) => a.name);
    const img = assets.find((a) => a.kind === KIND.IMAGE)?.name;
    const w: Widget = type === "text" ? { type, x: 20, y: 20, font: fonts.find((f) => f.includes("600")) || fonts[0], size: 22, text: "{pm25}", color: "#172326" }
      : type === "image" ? { type, x: 20, y: 20, src: img || "" }
      : type === "rain" ? { type, x: 0, y: 0, w: W, h: H, font: fonts.find((f) => f.includes("500")) || fonts[0], size: 13, color: "#00FF41", speed: 12, density: 0.7, trail: 9, chars: "0123456789ABCDEF" }
      : { type, x: 20, y: 20, w: 120, h: 60, radius: 8, bg: "band" };
    const parentBox = sel && getW(design, sel)?.type === "box" ? sel : null;
    setDesign((d) => {
      const n = clone(d!);
      if (parentBox) { const p = getW(n, parentBox)!; (p.children ??= []).push(w); setSel([...parentBox, p.children.length - 1]); }
      else { n.pages[page].widgets.push(w); setSel([page, n.pages[page].widgets.length - 1]); }
      return n;
    });
  };
  const removeSel = () => { if (!sel) return; setDesign((d) => { const n = clone(d!); listAt(n, sel).splice(sel[sel.length - 1], 1); return n; }); setSel(null); };
  const moveSel = (dir: -1 | 1) => {
    if (!sel || !design) return;
    const i = sel[sel.length - 1], list = listAt(design, sel), j = i + dir;
    if (j < 0 || j >= list.length) return;
    setDesign((d) => { const n = clone(d!), l = listAt(n, sel); [l[i], l[j]] = [l[j], l[i]]; return n; });
    setSel([...sel.slice(0, -1), j]);
  };
  const addPage = () => setDesign((d) => { const n = clone(d!); n.pages.push({ id: freeId(n, "page"), title: `Page ${n.pages.length + 1}`, bg: "#19282C", widgets: [] }); setPage(n.pages.length - 1); return n; });
  // the Flow stage: duplicate / delete a page (its links go too), a new button that links two pages
  const duplicatePage = (i: number) => setDesign((d) => {
    const n = clone(d!), src = n.pages[i], copy = clone(src);
    copy.id = freeId(n, `${src.id}_`); copy.title = `${src.title || src.id} copy`; delete copy.show_on;
    n.pages.splice(i + 1, 0, copy); return n;
  });
  const deletePage = (i: number) => {
    if (!design || i === 0 || design.pages.length < 2) return;
    const gone = design.pages[i].id;
    setDesign((d) => {
      const n = clone(d!);
      n.pages.splice(i, 1);
      const unlink = (ws: Widget[] | undefined) => ws?.forEach((w) => { if (w.on_click === `page:${gone}`) delete w.on_click; unlink(w.children); });
      n.pages.forEach((p) => unlink(p.widgets));
      return n;
    });
    setPage(0); setSel(null); addLog(`deleted page ${gone} and the taps that went to it`);
  };
  const addLinkButton = (i: number, target: string, text: string) => {
    const font = assets.find((a) => a.kind === KIND.FONT && a.name.includes("500"))?.name ?? assets.find((a) => a.kind === KIND.FONT)?.name;
    setDesign((d) => {
      const n = clone(d!);
      n.pages[i].widgets.push({ type: "box", x: 0, y: -10, w: 120, h: 36, align: "bottom-mid", radius: 18, bg: "#365E62", pressed_bg: "#2A3C40", on_click: target, ext_click: 6,
        children: [{ type: "text", x: 0, y: 0, align: "center", ...(font ? { font } : {}), size: 14, text: `${text} ›`, color: "#F6F5EC" }] });
      return n;
    });
    addLog(`new button on ${design?.pages[i].title ?? "the page"}: goes to ${text}`);
  };
  const removePage = () => { if (!design || design.pages.length < 2 || page === 0) return; setDesign((d) => { const n = clone(d!); n.pages.splice(page, 1); return n; }); setPage(0); };
  return { update, updatePage, addWidget, removeSel, moveSel, addPage, duplicatePage, deletePage, addLinkButton, removePage };
}
