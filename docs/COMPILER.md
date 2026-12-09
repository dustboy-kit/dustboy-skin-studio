# The design compiler (nc28c) and the Studio's code view

One design, four ways to write it, and a build to the `.skin.wasm` the board runs. The Studio's code view
and the command-line compiler share one core (`studio/src/lib/`), so a file means the same thing in both.

```
YAML ─┐                     ┌─ design.json ── bundle.py ── .skin.wasm ── board
XML  ─┼── read ── checks ───┤
JSON ─┤                     └─ any other format (write)
JS   ─┘
```

## Command line

```
bun tools/nc28c.ts convert designs/matrix/design.json --to yaml -o matrix.yaml
bun tools/nc28c.ts convert matrix.yaml --to xml          # yaml | xml | json | js
bun tools/nc28c.ts check matrix.yaml --assets designs/matrix/assets
bun tools/nc28c.ts build matrix.yaml --assets designs/matrix/assets -o matrix.skin.wasm
bun tools/nc28c.ts build docs/examples/bands.gen.js --run --assets designs/classic/assets -o bands.skin.wasm
```

- The format comes from the extension (`.yaml .yml .xml .json .js .mjs`).
- `check` prints problems like a compiler (`file:line:col: error: …`) and exits 1 on an error.
- `build` refuses a design with errors (warnings are fine), then packs it with `sdk/bundle.py`: the same
  packer as `./build.sh` and the site, so the board checks what it always checks.
- `--assets` defaults to `assets/` next to the input file.

## The formats

All four read back exactly what they wrote (tested on every design in `designs/`, page by page and whole).

| Format | Example | Notes |
|---|---|---|
| YAML | `- type: text` / `  x: 12` | ESPHome style. Keeps your comments while you edit on the canvas. Write colours in quotes: `color: "#CD0000"` (a bare `#` starts a comment; the checker says so). |
| XML | `<text x="12" text="AIR"><when if="band>=4" color="#CD0000"/></text>` | Android-layout style: a widget is an element named by its type, rules are `<when>` children. |
| JSON | `{"type": "text", "x": 12}` | The board's own format (`design.json`). |
| JS | `export default { pages: [ … ] };` | Read as data and never run: comments, unquoted keys, `'…'` strings and trailing commas are fine. |

### XML mapping (the rules a port must follow)

- `<page id=… title=… bg=…>` holds widgets; `<design abi=… name=…>` holds `<screen/>`, `<palette/>`, `<bands>` and `<page>`s.
- A widget's scalar keys are attributes. Its `when` rules are `<when …/>` children, its `children` are nested widget elements.
- Attributes are text, so types come from the engine's key list: `abi x y w h size radius border_w border_opa bg_opa
  blink_ms typing_ms typing_repeat_ms speed density trail ext_click timeout_ms hidden` are numbers, everything else is
  text. A value of another type is listed in `types="key:n|s|b|z"` (number, string, bool, null).
- A list of plain values (`bands.colors`, `bands.limits`) is `<colors><s>#00BFF3</s>…</colors>` (`<n>` for numbers);
  an empty list is `<key list=""/>`. Anything else odd is kept as `<json key="…">…</json>`.
- A widget type that is not a valid element name (or is `when`, `json`, `page`, `design`, `widget`) is written `<widget type="…">`.
- Escapes: `&amp; &lt; &quot;` and `&#10; &#13; &#9;` for line breaks and tabs in attributes; `>` stays as is.

### JS that computes a design

Code (loops, functions) cannot come back from the canvas: after one drag the loop is gone and only its result is
left. So computing JS is a one-way input: `--run` executes the module (default export: a design, or a function
that returns one). Convert its result to YAML to keep editing two-way.

## The checks (lib/validate.ts)

After parsing, the compiler checks what the board will do with the design. Every rule comes from
`sdk/engine_core.c`; all shipped designs pass with no warnings.

| | Checked |
|---|---|
| error | wrong value types (`x: "left"`), colours that are not `#RRGGBB`/`band`/`band1…5`/`$name` (and palette names that do not exist), `align` and `text_align` values, conditions the board cannot read (the rule never applies), `on_click` to a page that does not exist, fonts or images missing from the assets, duplicate page ids, and the board's limits: 12 pages, 400 widgets, nested 8 deep, 4 rains, 32 moving widgets, 32 KB of design text |
| warning | keys the board ignores (with "did you mean"), unknown widget types (drawn as a box), values outside the engine's range (it clamps them), `{placeholders}` the board does not fill in (they show nothing) |

## The Studio's code view

- **Code** in the canvas toolbar opens the editor beside the canvas (CodeMirror, loaded when it opens).
- Formats: YAML, XML, JSON, JS. Scope: this page or the whole design.
- Two-way: type, and the canvas follows once the text is valid; drag or use the inspector, and the text follows.
- Selecting a widget on the canvas highlights its lines. Putting the cursor in a widget's lines selects it.
- Problems are marked in the gutter (hover for the message). The footer counts them and jumps to the first one.
- **when** in the inspector is a rule builder: if [PM2.5 band] [≥] [4] → change [text colour] to [red]. Only what the
  engine understands can be picked, and a dot shows whether the rule is true in the preview now.
- **Start from…** shows every ready-made design as a live preview.

## The compiler as WebAssembly (nc28c.wasm)

The core is also written in Zig and built to WebAssembly: `compiler/nc28c.zig` → `dist/nc28c.wasm` (54 KB, no
imports: it runs in a browser, Node, Bun, or any WASM runtime). Basic first: it reads JSON, XML and JS (data only)
and writes JSON, XML, JS and YAML. Reading YAML is still TypeScript-only.

```
compiler/build.sh                                                   # zig 0.16 -> dist/nc28c.wasm
bun tools/nc28c-wasm.ts convert designs/matrix/design.json --to xml   # the CLI on the wasm build
```

From code: `loadNc28c()(text, "json", "xml", "design")` (tools/nc28c-wasm.ts) returns `{ ok, text }` or
`{ ok: false, error, line }`. The raw ABI: `nc28c_alloc(n)`, `nc28c_convert(ptr, len, from, to, scope)`
(formats 0 json, 1 xml, 2 yaml, 3 js; scope 0 page, 1 design), `nc28c_out_ptr()`, `nc28c_out_len()`,
`nc28c_err_line()`, `nc28c_free(ptr, n)`.

`studio/src/lib/wasm.test.ts` holds it to the TypeScript compiler on every design: JSON, XML and JS come out
byte for byte the same, its YAML reads back to the same design, XML and JS read back losslessly, and errors
name the same line.

## Tests (the spec for a port)

```
cd studio && bun test        # 135 tests: formats both ways on every design, checks, rule grammar, the wasm build
cd studio && bunx tsc -p .   # strict TypeScript, no `any`
```

A port of the compiler (Zig or Rust compiled to `.wasm`, for example) is correct when it passes the same cases:
every design reads back unchanged in every format, the same problems on the same paths, the same errors.
