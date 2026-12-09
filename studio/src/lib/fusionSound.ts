// Fusion sounds, synthesised with Web Audio (no files): a power hum that rises with closeness, little zaps with
// the lightning, a rising sweep and a bright chord when the boards fuse, a falling sweep when they part.
// The browser only starts audio after a click or a drag, so the context is made on the first gesture.
let ctx: AudioContext | null = null, master: GainNode | null = null;
let hum: { a: OscillatorNode; b: OscillatorNode; f: BiquadFilterNode; g: GainNode } | null = null;

export function soundOn(): boolean { return localStorage.getItem("nc28.fusionSound2") !== "off"; }   // "2": forget the off saved by the old toggle
export function setSoundOn(on: boolean) { localStorage.setItem("nc28.fusionSound2", on ? "on" : "off"); if (!on) humLevel(0); }

/** call from a click or pointerdown: makes (or wakes) the audio context */
export function wake() {
  if (!soundOn()) return;
  if (!ctx) { ctx = new AudioContext(); master = ctx.createGain(); master.gain.value = 1;
    const comp = ctx.createDynamicsCompressor(); master.connect(comp); comp.connect(ctx.destination); }   // loud but not clipping
  if (ctx.state === "suspended") void ctx.resume();
}
/** "running" once the browser let the sound start; anything else means a click is still needed */
export const audioState = () => (ctx ? ctx.state : "none");
(globalThis as Record<string, unknown>).__fusionAudio = () => ({ state: audioState(), on: soundOn() });   // for checking from devtools
const ready = () => (ctx && master && ctx.state === "running" && soundOn() ? ctx : null);

/** the hum: 0 = silent, 1..100 = closeness */
export function humLevel(pct: number) {
  const c = ready();
  if (!c || !master) { if (hum && ctx) hum.g.gain.setTargetAtTime(0, ctx.currentTime, 0.05); return; }
  if (!hum) {
    const a = c.createOscillator(), b = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain();
    a.type = "sawtooth"; b.type = "sine"; f.type = "lowpass"; f.Q.value = 6; g.gain.value = 0;
    a.connect(f); b.connect(f); f.connect(g); g.connect(master); a.start(); b.start();
    hum = { a, b, f, g };
  }
  const t = c.currentTime, on = pct > 0;
  hum.a.frequency.setTargetAtTime(55 + pct * 1.6, t, 0.08);
  hum.b.frequency.setTargetAtTime(110 + pct * 3.3, t, 0.08);
  hum.f.frequency.setTargetAtTime(220 + pct * 22, t, 0.08);
  hum.g.gain.setTargetAtTime(on ? 0.08 + pct / 400 : 0, t, 0.08);
}

function noise(c: AudioContext, sec: number) {
  const buf = c.createBuffer(1, Math.ceil(c.sampleRate * sec), c.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const s = c.createBufferSource(); s.buffer = buf; return s;
}
const LOUD = 3.5;   // every one-shot, against the hum (Nat 2026-12-08: "too quiet")
function env(c: AudioContext, peak: number, attack: number, decay: number, at = c.currentTime) {
  peak = Math.min(0.95, peak * LOUD);
  const g = c.createGain(); g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(peak, at + attack); g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
  g.connect(master!); return g;
}

/** a short crackle with the lightning */
export function zap(strength = 0.5) {
  const c = ready(); if (!c) return;
  const n = noise(c, 0.08), f = c.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 2500 + Math.random() * 3000; f.Q.value = 2;
  n.connect(f); f.connect(env(c, 0.05 + strength * 0.08, 0.002, 0.07)); n.start();
}

/** the boards become one */
export function fuseSound() {
  const c = ready(); if (!c) return;
  const t = c.currentTime;
  const sw = c.createOscillator(); sw.type = "sawtooth"; sw.frequency.setValueAtTime(180, t); sw.frequency.exponentialRampToValueAtTime(1400, t + 0.35);
  const sf = c.createBiquadFilter(); sf.type = "lowpass"; sf.frequency.setValueAtTime(600, t); sf.frequency.exponentialRampToValueAtTime(5000, t + 0.35);
  sw.connect(sf); sf.connect(env(c, 0.12, 0.02, 0.4, t)); sw.start(t); sw.stop(t + 0.5);
  const boom = c.createOscillator(); boom.type = "sine"; boom.frequency.setValueAtTime(120, t + 0.33); boom.frequency.exponentialRampToValueAtTime(40, t + 1);
  boom.connect(env(c, 0.4, 0.01, 0.8, t + 0.33)); boom.start(t + 0.33); boom.stop(t + 1.3);
  const wh = noise(c, 0.9), wf = c.createBiquadFilter(); wf.type = "highpass"; wf.frequency.value = 1500;
  wh.connect(wf); wf.connect(env(c, 0.06, 0.3, 0.6, t)); wh.start(t);
  [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((hz, i) => {   // C major, bell-like
    const o = c.createOscillator(); o.type = "triangle"; o.frequency.value = hz;
    o.connect(env(c, 0.07, 0.01, 1.6, t + 0.36 + i * 0.05)); o.start(t + 0.36 + i * 0.05); o.stop(t + 2.4);
  });
}

/** the boards come apart */
export function partSound() {
  const c = ready(); if (!c) return;
  const t = c.currentTime, o = c.createOscillator(); o.type = "square";
  o.frequency.setValueAtTime(700, t); o.frequency.exponentialRampToValueAtTime(110, t + 0.4);
  const f = c.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 1800;
  o.connect(f); f.connect(env(c, 0.07, 0.01, 0.45, t)); o.start(t); o.stop(t + 0.55);
}

/** a dance in `ms` split into `n` frames (the design's near page): a step sound on each dance frame, a riser
 * while the paws meet, the boom on the flash frame and the chord when the PRIME cat comes out. */
export function danceSound(ms: number, n = 10) {
  const c = ready(); if (!c) return;
  const t0 = c.currentTime, slot = ms / 1000 / n;
  const flash = Math.round(n * 0.7), meet = flash - 2;
  for (let k = 0; k < meet; k++) {   // the steps: a soft whoosh and a tick, alternating pitch like two dancers
    const at = t0 + k * slot, w = noise(c, 0.16), f = c.createBiquadFilter();
    f.type = "bandpass"; f.frequency.value = k % 2 ? 900 : 1400; f.Q.value = 1.2;
    w.connect(f); f.connect(env(c, 0.07, 0.02, 0.14, at)); w.start(at);
    const o = c.createOscillator(); o.type = "triangle"; o.frequency.value = k % 2 ? 392 : 523.25;
    o.connect(env(c, 0.05, 0.005, 0.12, at)); o.start(at); o.stop(at + 0.2);
  }
  const r0 = t0 + meet * slot, r1 = t0 + flash * slot;   // the riser while the paws meet
  const ri = c.createOscillator(); ri.type = "sawtooth"; ri.frequency.setValueAtTime(150, r0); ri.frequency.exponentialRampToValueAtTime(1600, r1);
  const rf = c.createBiquadFilter(); rf.type = "lowpass"; rf.frequency.setValueAtTime(500, r0); rf.frequency.exponentialRampToValueAtTime(6000, r1);
  const rg = c.createGain(); rg.gain.setValueAtTime(0.0001, r0); rg.gain.exponentialRampToValueAtTime(0.12, r1); rg.gain.exponentialRampToValueAtTime(0.0001, r1 + 0.08);
  ri.connect(rf); rf.connect(rg); rg.connect(master!); ri.start(r0); ri.stop(r1 + 0.1);
  const boom = c.createOscillator(); boom.type = "sine"; boom.frequency.setValueAtTime(130, r1); boom.frequency.exponentialRampToValueAtTime(38, r1 + 0.9);
  boom.connect(env(c, 0.45, 0.01, 0.9, r1)); boom.start(r1); boom.stop(r1 + 1.2);
  const cr = noise(c, 1.1), cf = c.createBiquadFilter(); cf.type = "highpass"; cf.frequency.value = 1200;
  cr.connect(cf); cf.connect(env(c, 0.09, 0.005, 1, r1)); cr.start(r1);
  const p = t0 + (n - 1) * slot;   // the PRIME cat: a bright chord
  [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568].forEach((hz, i) => {
    const o = c.createOscillator(); o.type = "triangle"; o.frequency.value = hz;
    o.connect(env(c, 0.06, 0.01, 1.8, p + i * 0.04)); o.start(p + i * 0.04); o.stop(p + 2.2);
  });
}
