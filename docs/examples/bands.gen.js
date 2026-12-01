// A design computed by code: five band tiles from a loop, the current band outlined.
// JS that computes a design is a one-way input (it is run, on purpose):
//   bun tools/nc28c.ts build docs/examples/bands.gen.js --run --assets designs/classic/assets -o bands.skin.wasm
//   bun tools/nc28c.ts convert docs/examples/bands.gen.js --run --to yaml -o bands.yaml   # then edit it two-way
const names = ["Excellent", "Good", "Moderate", "Unhealthy", "Very unhealthy"];
const tiles = names.map((n, i) => ({
  type: "box", x: 10 + i * 61, y: 150, w: 56, h: 70, radius: 8, bg: `band${i + 1}`,
  when: [{ if: `band==${i + 1}`, border_w: 3, border_color: "#FFFFFF" }],
  children: [{ type: "text", x: 0, y: 6, align: "top-mid", font: "kanit500.ttf", size: 11, text: n.split(" ")[0], color: "#172326" }],
}));
export default {
  abi: 1, name: "bands-gen", version: "0.1.0", author: "nc28c --run", title: "Band tiles made by a loop",
  screen: { w: 320, h: 240 },
  pages: [{ id: "main", title: "Main", bg: "#101418", widgets: [
    { type: "text", x: 12, y: 44, font: "kanit600.ttf", size: 56, text: "{pm25}", color: "band" },
    { type: "text", x: 14, y: 118, font: "kanit500.ttf", size: 16, text: "PM2.5 µg/m³ · {band_en}", color: "#C1CECA" },
    ...tiles,
  ] }],
};
