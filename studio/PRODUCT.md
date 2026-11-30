# NC28 Skin Studio — product

Assumptions are inferred from the brief (Nat, 2026-11-28), not from an interview, except where marked.

- **What**: a browser studio for designing the 320x240 screen of the DustBoy NC28 air-quality sensor.
  It previews the real skin engine (WebAssembly LVGL) live, then builds a `.skin.wasm` that you
  download or upload to a board.
- **Who**: the DustBoy team first (Nat, hardware team), later teachers/makers who want their own
  screen. Desktop browser, mouse, a wide screen.
- **Job**: change a page's look safely: pick a page (tab), select a widget on the canvas, edit its
  properties, check every sensor state (bands, Wi-Fi, no data, wake page), ship it.
- **Non-negotiable** (Nat): what you see must match the device exactly; a skin a user makes must
  never break the device (the build is validated before download or upload).
- **Mode**: Operate. Tool aesthetic, dense, calm. Tailwind (Nat). The canvas is the hero.
