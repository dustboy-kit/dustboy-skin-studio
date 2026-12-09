#!/usr/bin/env python3
"""Paper artboards (480x480 wall panel screens) -> Skin Studio design.json pages.

  paper2design.py out.json            every artboard named "S<n> · ..."
Flattens each artboard into absolute box + text widgets (the engine draws in list order).
Kanit weights map to the board fonts kanit400/500/600; other fonts fall back to Kanit.
SVG icons and images are listed as skipped (the engine has mdi.ttf icons only).
"""
import json, re, sys
sys.path.insert(0, "/Users/beta/.claude/skills/paper-grid-arrange")
import grid

F = "01M9C5YYYMH6CS3W0VTYPR9S90"
P = grid.Paper()
KANIT_LH = 1.495          # Kanit ascent+descent per em: the engine's line box


def j(name, **a):
    return json.loads(P.tool(name, fileId=F, **a)[-1])


def color(c):
    """CSS colour -> (#RRGGBB, opacity 0-255) or None"""
    if not c or c in ("transparent", "none"):
        return None
    c = c.strip()
    m = re.fullmatch(r"#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?", c)
    if m:
        return "#" + m.group(1).upper(), int(m.group(2), 16) if m.group(2) else 255
    m = re.fullmatch(r"#([0-9a-fA-F]{3})", c)
    if m:
        return "#" + "".join(ch * 2 for ch in m.group(1)).upper(), 255
    m = re.fullmatch(r"rgba?\(([^)]*)\)", c)
    if m:
        p = [x.strip() for x in re.split(r"[ ,/]+", m.group(1)) if x.strip()]
        r, g, b = (int(float(x)) for x in p[:3])
        a = float(p[3].rstrip("%")) / (100 if p[3].endswith("%") else 1) if len(p) > 3 else 1
        if a <= 0:
            return None
        return f"#{r:02X}{g:02X}{b:02X}", round(a * 255)
    return None


def px(v, d=0):
    try:
        return float(str(v).replace("px", "").split()[0])
    except Exception:
        return d


def font(weight):
    w = int(weight or 400)
    return "kanit600.ttf" if w >= 600 else "kanit500.ttf" if w >= 500 else "kanit400.ttf"


def border(st):
    w = px(st.get("borderWidth") or st.get("borderTopWidth"))
    col = st.get("borderColor") or st.get("borderTopColor")
    b = st.get("border") or st.get("borderTop")
    if b and not w:
        m = re.match(r"([\d.]+)px\s+\w+\s+(.+)", b)
        if m:
            w, col = float(m.group(1)), m.group(2)
    c = color(col)
    return (round(w), c) if w and c else (0, None)


ICON_DIR = "/tmp/wp-hw/icons"
_seen = {}


def export_png(node_id):
    """export one SVG node at 1x; identical pictures share one asset name (icon_<hash8>.png)"""
    import hashlib, os, shutil
    os.makedirs(ICON_DIR, exist_ok=True)
    r = "".join(P.tool("export", fileId=F, nodes={node_id: [{"format": "png", "scale": "1x"}]}))
    m = re.search(r'"filePath":"([^"]+\.png)"', r)
    if not m or not os.path.exists(m.group(1)):
        print("export?", r[:300], file=sys.stderr)
        return None
    data = open(m.group(1), "rb").read()
    hx = hashlib.sha1(data).hexdigest()[:8]
    name = f"icon_{hx}.png"
    if hx not in _seen:
        shutil.copy(m.group(1), f"{ICON_DIR}/{name}")
        _seen[hx] = name
    os.makedirs("/tmp/wp-hw/paper-exports", exist_ok=True)
    shutil.move(m.group(1), "/tmp/wp-hw/paper-exports/" + node_id + ".png")   # keep ~/Downloads clean
    return name


def walk(node_id, ox, oy, out, skipped):
    kids = j("get_children", nodeIds=[node_id])["parents"][0]["children"]
    if not kids:
        return
    styles = j("get_computed_styles", nodeIds=[k["id"] for k in kids])["styles"]
    for k in kids:
        info = j("get_node_info", nodeId=k["id"])
        if not info.get("isVisible", True):
            continue
        st = styles.get(k["id"], {})
        x, y = ox + k["x"], oy + k["y"]
        w, h = info["width"], info["height"]
        comp = k["component"]
        if comp == "Text":
            txt = (info.get("textContent") or "").strip()
            if not txt:
                continue
            size = round(px(st.get("fontSize"), 16))
            lh = px(st.get("lineHeight"), size * KANIT_LH)
            c = color(st.get("color")) or ("#FFFFFF", 255)
            wd = {"type": "text", "x": round(x), "y": round(y + (lh - size * KANIT_LH) / 2),
                  "font": font(st.get("fontWeight")), "size": size, "text": txt, "color": c[0]}
            al = st.get("textAlign")
            if al in ("center", "right", "end"):
                wd["w"] = round(w)
                wd["text_align"] = "center" if al == "center" else "right"
            if "\n" in txt or h > lh * 1.6:
                wd["w"] = round(w)
            out.append(wd)
            continue
        if comp in ("SVG", "Svg", "Image", "Img") or comp.lower().startswith("svg"):
            if w * h > 200 * 200 and not (w <= 420 and h <= 130):   # big rings/arcs: too many bytes, drawn as boxes instead
                skipped.append(f"{comp} {k['name']} @{round(x)},{round(y)} {round(w)}x{round(h)}")
                continue
            src = export_png(k["id"])
            if src:
                out.append({"type": "image", "x": round(x), "y": round(y), "src": src})
            else:
                skipped.append(f"{comp} {k['name']} export failed")
            continue
        bg = color(st.get("backgroundColor"))
        bw, bc = border(st)
        if bg or bw:
            box = {"type": "box", "x": round(x), "y": round(y), "w": round(w), "h": round(h),
                   "radius": round(min(px(st.get("borderRadius")), min(w, h) / 2))}
            box["bg"], opa = bg if bg else ("#000000", 0)
            o = float(st.get("opacity", 1) or 1)
            if o < 1:
                opa = round(opa * o)
            if opa < 255:
                box["bg_opa"] = opa
            if bw:
                box["border_w"], box["border_color"] = bw, bc[0]
            out.append(box)
        if k.get("childCount"):
            walk(k["id"], x, y, out, skipped)


def main():
    out_path = sys.argv[1]
    arts = []
    txt = "".join(P.tool("get_basic_info", fileId=F))
    for m in re.finditer(r'\{"id":"(\w+)","name":"(S(\d+) · [^"]+)"', txt):
        arts.append((int(m.group(3)), m.group(1), m.group(2)))
    arts.sort()
    pages, report = [], {}
    for n, aid, name in arts:
        st = j("get_computed_styles", nodeIds=[aid])["styles"].get(aid, {})
        bg = (color(st.get("backgroundColor")) or ("#0A0B0C", 255))[0]
        widgets, skipped = [], []
        walk(aid, 0, 0, widgets, skipped)
        title = name.split(" · ", 1)[1]
        pages.append({"id": f"s{n}", "title": f"S{n} {title}", "bg": bg, "widgets": widgets})
        report[f"S{n}"] = {"widgets": len(widgets), "skipped": skipped}
        print(f"S{n:<3} {len(widgets):3} widgets, {len(skipped)} skipped  {title}", flush=True)
    json.dump({"pages": pages, "report": report}, open(out_path, "w"), ensure_ascii=False, indent=1)


main()
