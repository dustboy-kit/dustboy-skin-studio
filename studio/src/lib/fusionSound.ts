// Fusion sounds, synthesised with Web Audio (no files): a power hum that rises with closeness, little zaps with
// the lightning, a rising sweep and a bright chord when the boards fuse, a falling sweep when they part.
// The browser only starts audio after a click or a drag, so the context is made on the first gesture.
let ctx: AudioContext | null = null, master: GainNode | null = null;
let hum: { a: OscillatorNode; b: OscillatorNode; f: BiquadFilterNode; g: GainNode } | null = null;

export function soundOn(): boolean { return localStorage.getItem("nc28.fusionSound") !== "off"; }
export function setSoundOn(on: boolean) { localStorage.setItem("nc28.fusionSound", on ? "on" : "off"); if (!on) humLevel(0); }

/** call from a click or pointerdown: makes (or wakes) the audio context */
export function wake() {
  if (!soundOn()) return;
  if (!ctx) { ctx = new AudioContext(); master = ctx.createGain(); master.gain.value = 0.6; master.connect(ctx.destination); }
  if (ctx.state === "suspended") void ctx.resume();
}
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
  hum.g.gain.setTargetAtTime(on ? 0.025 + pct / 1400 : 0, t, 0.08);
}

function noise(c: AudioContext, sec: number) {
  const buf = c.createBuffer(1, Math.ceil(c.sampleRate * sec), c.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const s = c.createBufferSource(); s.buffer = buf; return s;
}
function env(c: AudioContext, peak: number, attack: number, decay: number, at = c.currentTime) {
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
