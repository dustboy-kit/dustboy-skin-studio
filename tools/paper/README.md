# tools/paper: Paper sketches -> a Studio design

The wall panel design (`designs/wall-panel`, board `panel4`) is drawn in Paper first (file
"DustBoy Wall Panel — sketches", artboards `S1 · …` to `S19 · …`, 480 x 480) and converted here,
so the Studio shows the same screens as the sketches.

```
python3 tools/paper/paper2design.py /tmp/s-pages.json        # needs the Paper desktop app open (local MCP)
python3 tools/paper/assemble.py /tmp/s-pages.json designs tools/paper/live.json tools/paper/links.json
cp /tmp/wp-hw/icons/*.png designs/wall-panel/assets/          # the SVG icons, exported at 1x
```

- `paper2design.py` walks every artboard: frames with a fill or border become `box`, text becomes `text`
  (Kanit 400/500/600, the board fonts), small SVGs are exported as PNG `image`s (identical ones share a file).
  Big rings are skipped and drawn as `arc` widgets by `assemble.py`.
- `assemble.py` builds one design: page order, live values (`live.json`: the sample "48" becomes `{pm25}`),
  taps (`links.json`: a text on a button -> `page:<id>`), back arrows, the band scale, the arcs.
- It talks to Paper through the stdio client in `~/.claude/skills/paper-grid-arrange/grid.py`.
- Kanit on the board has no ‹ › – —: they become < > -.
