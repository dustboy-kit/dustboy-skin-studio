// DustBoy Kit: the ready-made OLED designs (the Kit studio's "Start from" list and the Gallery).
import { makeWidget, type Align, type KitDesign, type KitPage, type KitType, type KitWidget, type Src, type TextFont, type When } from "./model";

export const KIT_TEMPLATES: { id: string; label: string; desc: string; tags: string[]; make: () => KitDesign }[] = [
  { id: "starter", label: "Big PM2.5 + all three", desc: "The status bar, a big PM2.5, then PM1 / PM2.5 / PM10 side by side.", tags: ["original"], make: () => starterKit() },
  { id: "plain", label: "Original Kit screen", desc: "The screen the Kit ships with: three readings.", tags: ["original"], make: () => plainKit() },
  { id: "vfd", label: "VFD clock", desc: "Segment-digit clock with a blinking colon, then a big PM2.5.", tags: ["clock", "retro"], make: () => vfdKit() },
  { id: "face", label: "Smiley face", desc: "A face that smiles, goes flat or frowns with the air.", tags: ["kids", "fun"], make: () => faceKit() },
  { id: "traffic", label: "Traffic light", desc: "Three lamps: green, yellow or red for the PM2.5 now.", tags: ["kids"], make: () => trafficKit() },
  { id: "meter", label: "Bar meter", desc: "PM2.5 as a bar from 0 to 100, with marks at 25 and 50.", tags: ["chart"], make: () => meterKit() },
  { id: "poster", label: "Poster number", desc: "One huge PM2.5 number and nothing else to read.", tags: ["minimal"], make: () => posterKit() },
  { id: "rotate", label: "Three big pages", desc: "PM1, PM2.5 and PM10 each get the whole screen, in turn.", tags: ["pages"], make: () => rotateKit() },
  { id: "clock", label: "Desk clock", desc: "Only the time, as big as the screen allows.", tags: ["clock"], make: () => clockKit() },
];

const kw = (t: KitType, p: Partial<KitWidget> = {}) => ({ ...makeWidget(t), ...p }) as KitWidget;
const band3 = (x: number, y: number, align: Align = "TOP_LEFT", font: TextFont = "header"): KitWidget[] => [
  kw("text", { x, y, font, align, text: "GOOD", when: "good" }),
  kw("text", { x, y, font, align, text: "FAIR", when: "fair" }),
  kw("text", { x, y, font, align, text: "BAD!", when: "bad" }),
];

function faceKit(): KitDesign {
  const l = (x: number, y: number, x2: number, y2: number, when: When) => kw("line", { x, y, x2, y2, when });
  return {
    kind: "dustboy-kit-oled", version: 1, name: "smiley-face",
    pages: [{ id: "f", title: "Face", seconds: 6, widgets: [
      kw("circle", { x: 16, y: 16, r: 15 }),
      kw("circle", { x: 11, y: 11, r: 2, fill: true }),
      kw("circle", { x: 21, y: 11, r: 2, fill: true }),
      l(9, 18, 12, 22, "good"), l(12, 22, 20, 22, "good"), l(20, 22, 23, 18, "good"),
      l(10, 21, 22, 21, "fair"),
      l(9, 24, 12, 20, "bad"), l(12, 20, 20, 20, "bad"), l(20, 20, 23, 24, "bad"),
      kw("text", { x: 38, y: 1, font: "label", text: "THE AIR IS" }),
      ...band3(38, 11),
      kw("text", { x: 38, y: 23, font: "label", text: "PM2.5 {pm25}" }),
      kw("wifi", { x: 118, y: 22, when: "nowifi" }),
    ] }],
  };
}

function trafficKit(): KitDesign {
  const lamp = (x: number, when: When) => [kw("circle", { x, y: 16, r: 9 }), kw("circle", { x, y: 16, r: 6, fill: true, when })];
  return {
    kind: "dustboy-kit-oled", version: 1, name: "traffic-light",
    pages: [{ id: "t", title: "Lamps", seconds: 6, widgets: [
      kw("rect", { x: 0, y: 3, w: 62, h: 26 }),
      ...lamp(11, "bad"), ...lamp(31, "fair"), ...lamp(51, "good"),
      kw("text", { x: 68, y: 1, font: "label", text: "PLAY OUT?" }),
      kw("text", { x: 68, y: 11, font: "header", text: "YES!", when: "good" }),
      kw("text", { x: 68, y: 11, font: "header", text: "SHORT", when: "fair" }),
      kw("text", { x: 68, y: 11, font: "header", text: "STAY IN", when: "bad" }),
      kw("text", { x: 68, y: 23, font: "label", text: "PM2.5 {pm25}" }),
    ] }],
  };
}

function meterKit(): KitDesign {
  return {
    kind: "dustboy-kit-oled", version: 1, name: "bar-meter",
    pages: [{ id: "m", title: "Meter", seconds: 6, widgets: [
      kw("text", { x: 2, y: 0, font: "label", text: "PM2.5" }),
      kw("value", { x: 126, y: 0, font: "header", align: "TOP_RIGHT", src: "pm25" }),
      ...band3(40, 0, "TOP_LEFT", "label"),
      kw("rect", { x: 1, y: 12, w: 126, h: 10 }),
      kw("bar", { x: 3, y: 14, w: 122, h: 6, src: "pm25", max: 100 }),
      kw("line", { x: 33, y: 22, x2: 33, y2: 24 }),
      kw("line", { x: 64, y: 22, x2: 64, y2: 24 }),
      kw("text", { x: 2, y: 24, font: "label", text: "0" }),
      kw("text", { x: 33, y: 24, font: "label", align: "TOP_CENTER", text: "25" }),
      kw("text", { x: 64, y: 24, font: "label", align: "TOP_CENTER", text: "50" }),
      kw("text", { x: 126, y: 24, font: "label", align: "TOP_RIGHT", text: "100" }),
    ] }],
  };
}

function posterKit(): KitDesign {
  return {
    kind: "dustboy-kit-oled", version: 1, name: "poster",
    pages: [{ id: "p", title: "Number", seconds: 6, widgets: [
      kw("big", { x: 88, y: 2, h: 28, src: "pm25" }),
      kw("text", { x: 94, y: 2, font: "label", text: "PM2.5" }),
      ...band3(94, 14),
    ] }],
  };
}

function rotateKit(): KitDesign {
  const page = (id: string, label: string, src: Src): KitPage => ({ id, title: label, seconds: 3, widgets: [
    kw("text", { x: 2, y: 2, font: "header", text: label }),
    kw("text", { x: 2, y: 20, font: "label", text: "ug/m3" }),
    kw("big", { x: 124, y: 3, h: 26, src }),
  ] });
  return { kind: "dustboy-kit-oled", version: 1, name: "three-pages", pages: [page("a", "PM1", "pm1"), page("b", "PM2.5", "pm25"), page("c", "PM10", "pm10")] };
}

function clockKit(): KitDesign {
  return {
    kind: "dustboy-kit-oled", version: 1, name: "desk-clock",
    pages: [{ id: "c", title: "Clock", seconds: 10, widgets: [
      kw("bigclock", { x: 14, y: 1, h: 30, blink: true }),
      kw("wifi", { x: 118, y: 22, when: "nowifi" }),
    ] }],
  };
}

function vfdKit(): KitDesign {
  const w = (t: KitType, p: Partial<KitWidget> = {}) => ({ ...makeWidget(t), ...p }) as KitWidget;
  return {
    kind: "dustboy-kit-oled", version: 1, name: "vfd-clock",
    pages: [
      { id: "c", title: "Clock", seconds: 8, widgets: [
        w("bigclock", { x: 2, y: 4, h: 24, blink: true }),
        w("line", { x: 82, y: 2, x2: 82, y2: 29 }),
        w("text", { x: 103, y: 1, font: "label", align: "TOP_CENTER", text: "PM2.5" }),
        w("value", { x: 103, y: 10, font: "value", align: "TOP_CENTER", src: "pm25" }),
        w("text", { x: 103, y: 23, font: "label", align: "TOP_CENTER", text: "GOOD", when: "good" }),
        w("text", { x: 103, y: 23, font: "label", align: "TOP_CENTER", text: "FAIR", when: "fair" }),
        w("text", { x: 103, y: 23, font: "label", align: "TOP_CENTER", text: "BAD!", when: "bad" }),
        w("wifi", { x: 118, y: 22, when: "nowifi" }),
      ] },
      { id: "p", title: "Big PM2.5", seconds: 4, widgets: [
        w("text", { x: 2, y: 1, font: "label", text: "PM2.5" }),
        w("text", { x: 2, y: 10, font: "label", text: "ug/m3" }),
        w("big", { x: 96, y: 3, h: 26, src: "pm25" }),
        w("text", { x: 113, y: 12, font: "label", align: "TOP_CENTER", text: "GOOD", when: "good" }),
        w("text", { x: 113, y: 12, font: "label", align: "TOP_CENTER", text: "FAIR", when: "fair" }),
        w("text", { x: 113, y: 12, font: "label", align: "TOP_CENTER", text: "BAD!", when: "bad" }),
      ] },
    ],
  };
}

function plainKit(): KitDesign {
  const d = starterKit();
  return { ...d, name: "kit-original", pages: [{ ...d.pages[1], title: "Readings", seconds: 5 }] };
}

export function starterKit(): KitDesign {
  const w = (t: KitType, p: Partial<KitWidget> = {}) => ({ ...makeWidget(t), ...p }) as KitWidget;
  return {
    kind: "dustboy-kit-oled", version: 1, name: "my-kit-screen",
    pages: [
      {
        id: "p1", title: "Big PM2.5", seconds: 6, widgets: [
          w("status"),
          w("text", { x: 2, y: 13, font: "label", text: "PM2.5" }),
          w("big", { x: 74, y: 13, h: 17, src: "pm25" }),
          w("text", { x: 78, y: 15, font: "label", text: "ug/m3" }),
          w("text", { x: 78, y: 23, font: "label", text: "GOOD", when: "good" }),
          w("text", { x: 78, y: 23, font: "label", text: "FAIR", when: "fair" }),
          w("text", { x: 78, y: 23, font: "label", text: "BAD!", when: "bad" }),
        ],
      },
      {
        id: "p2", title: "All three", seconds: 4, widgets: [
          w("status"),
          w("line", { x: 42, y: 11, x2: 42, y2: 31 }),
          w("line", { x: 85, y: 11, x2: 85, y2: 31 }),
          w("text", { x: 21, y: 11, font: "label", align: "TOP_CENTER", text: "PM1" }),
          w("text", { x: 64, y: 11, font: "label", align: "TOP_CENTER", text: "PM2.5" }),
          w("text", { x: 106, y: 11, font: "label", align: "TOP_CENTER", text: "PM10" }),
          w("value", { x: 21, y: 19, src: "pm1" }),
          w("value", { x: 64, y: 19, src: "pm25" }),
          w("value", { x: 106, y: 19, src: "pm10" }),
        ],
      },
    ],
  };
}
