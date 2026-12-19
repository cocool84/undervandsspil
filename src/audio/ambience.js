// Calm underwater ambience: a soft detuned drone through slowly moving filters, a deep
// "water wash" and the odd tiny bubble. Night lowers and darkens it, and now and then a
// music box plays a little lullaby; in the open sea a whale sings far away now and then.
// In the dolphin bay we are at the water line: the underwater drone and the bubbles step
// back, surf rolls in every few seconds and a gull calls far away now and then.
// Plays on its own quiet bus, well under the effects, so every tap stands out clearly.

import { bloop, musicBox, whaleCall, gullFar, noteFreq } from './synth.js';

// Mix inside the ambience (the bus level is set by the engine).
const MIX = { drone: 0.3, wash: 0.55, bubbles: 1, music: 1, whales: 1, surf: 0.62, gulls: 1 };
// in the bay the underwater layers step back for the surf
const BAY_MIX = { drone: 0.45, bubbles: 0.35, wash: 0.45 };
const clampStep = (s) => Math.min(Math.max(s, 5), 12);

function brownNoise(ctx, seconds = 4) {
  const b = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
  const d = b.getChannelData(0);
  let last = 0;
  for (let i = 0; i < d.length; i++) {
    const w = Math.random() * 2 - 1;
    last = (last + 0.02 * w) / 1.02;
    d[i] = last * 3.5;
  }
  return b;
}

export class Ambience {
  constructor(ctx, bus) {
    this.ctx = ctx;
    this.bus = bus;
    this.started = false;
    this.nightOn = false;
    this.sea = false;
    this.bay = false;
  }

  // `parts` (tests) picks which layers to play: { drone, wash, bubbles }.
  start({ live = true, parts = MIX } = {}) {
    if (this.started) return;
    this.started = true;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    this.out = ctx.createGain();
    this.out.gain.setValueAtTime(0.0001, t);
    this.out.gain.exponentialRampToValueAtTime(1, t + 3);
    this.out.connect(this.bus);
    this.layers = {};
    const layer = (name) => {
      const g = ctx.createGain();
      g.gain.value = (parts[name] ? 1 : 0) * MIX[name];
      g.connect(this.out);
      this.layers[name] = g;
      return g;
    };

    // drone: C2, G2, C3 (night: a tone lower), gently detuned
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 420;
    this.filter.Q.value = 0.6;
    this.filter.connect(layer('drone'));
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.06;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 140;
    lfo.connect(lfoGain).connect(this.filter.frequency);
    lfo.start();
    this.drone = [
      [noteFreq(-10), 'sine', 0.5, -4],
      [noteFreq(-7), 'sine', 0.32, 3],
      [noteFreq(-5), 'triangle', 0.18, -2],
    ].map(([f, type, g, detune]) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f;
      o.detune.value = detune;
      const gain = ctx.createGain();
      gain.gain.value = g;
      o.connect(gain).connect(this.filter);
      o.start();
      return { o, base: f };
    });

    // water wash
    const wash = ctx.createBufferSource();
    wash.buffer = brownNoise(ctx);
    wash.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 520;
    bp.Q.value = 0.6;
    const wg = ctx.createGain();
    wg.gain.value = 0.55;
    const swell = ctx.createOscillator();
    swell.frequency.value = 0.09;
    const sg = ctx.createGain();
    sg.gain.value = 0.3;
    swell.connect(sg).connect(wg.gain);
    wash.connect(bp).connect(wg).connect(layer('wash'));
    wash.start();
    swell.start();

    // tiny ambient bubbles and (at night) the music box, scheduled a little ahead
    this.bubbleOut = layer('bubbles');
    this.bubbleT = t + 1;
    this.musicOut = layer('music');
    this.musicT = t + 5;
    this.whaleOut = layer('whales');
    this.whaleT = t + 6;
    this.gullOut = layer('gulls');
    this.gullT = t + 9;
    layer('surf');
    this.surfT = t + 1.5;
    if (this.bay) this.enterBay(t);
    if (!live) return;
    this.timer = setInterval(() => {
      const now = this.ctx.currentTime;
      this.bubbleT = Math.max(this.bubbleT, now + 0.05); // never pile up after a long pause
      this.musicT = Math.max(this.musicT, now + 0.05);
      this.whaleT = Math.max(this.whaleT, now + 0.05);
      this.gullT = Math.max(this.gullT, now + 0.05);
      this.surfT = Math.max(this.surfT, now + 0.05);
      this.scheduleBubbles(now + 1.2);
      this.scheduleMusic(now + 1.2);
      this.scheduleWhales(now + 1.2);
      this.scheduleGulls(now + 1.2);
      this.scheduleSurf(now + 1.2);
    }, 450);
  }

  // The dolphin bay's surf: soft waves washing in, one every 5–8 seconds. Its noise is only
  // made when the bay is first heard — never at the start of the app, where the reef and the
  // sea must get exactly the random numbers they always got (see the picture tests).
  enterBay(t) {
    const ctx = this.ctx;
    if (!this.surfGain) {
      const src = ctx.createBufferSource();
      src.buffer = brownNoise(ctx);
      src.loop = true;
      this.surfBand = ctx.createBiquadFilter();
      this.surfBand.type = 'bandpass';
      this.surfBand.frequency.value = 520;
      this.surfBand.Q.value = 0.5;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 2200;
      lp.Q.value = 0.4;
      this.surfGain = ctx.createGain();
      this.surfGain.gain.value = 0;
      const out = ctx.createGain();
      out.gain.value = 0;
      src.connect(this.surfBand).connect(lp).connect(this.surfGain).connect(out).connect(this.layers.surf);
      this.surfOut = out;
      src.start();
    }
    this.surfOut.gain.setTargetAtTime(1, t, 0.8);
    for (const name of Object.keys(BAY_MIX)) this.layers[name].gain.setTargetAtTime(this.layers[name].gain.value > 0 ? MIX[name] * BAY_MIX[name] : 0, t, 0.8);
    this.surfT = t + 1.2;
    this.gullT = t + 9; // the first gull soon after arriving
  }

  leaveBay(t) {
    this.surfOut?.gain.setTargetAtTime(0, t, 0.5);
    for (const name of Object.keys(BAY_MIX)) this.layers[name].gain.setTargetAtTime(this.layers[name].gain.value > 0 ? MIX[name] : 0, t, 0.8);
  }

  // One wave after the other: swelling for a couple of seconds, then running out on the
  // sand a little brighter, and nearly silent in between.
  scheduleSurf(until, rnd = Math.random) {
    while (this.surfT < until) {
      if (!this.bay || !this.surfGain) {
        this.surfT = until;
        return;
      }
      const t = this.surfT;
      const rise = 1.5 + rnd() * 0.7;
      const fall = 2.6 + rnd() * 0.8;
      const peak = 0.55 + rnd() * 0.45;
      const g = this.surfGain.gain;
      g.setValueAtTime(0.08, t);
      g.linearRampToValueAtTime(peak, t + rise);
      g.linearRampToValueAtTime(0.08, t + rise + fall);
      const f = this.surfBand.frequency;
      f.setValueAtTime(430, t);
      f.linearRampToValueAtTime(760, t + rise);
      f.linearRampToValueAtTime(950, t + rise + fall * 0.5);
      f.linearRampToValueAtTime(430, t + rise + fall);
      this.surfT = t + rise + fall + 0.6 + rnd() * 2.6;
    }
  }

  // In the bay: a gull far away, every half minute or so.
  scheduleGulls(until, rnd = Math.random) {
    while (this.gullT < until) {
      if (!this.bay) {
        this.gullT = until;
        return;
      }
      gullFar(this.ctx, this.gullOut, this.gullT, { note: [9, 10, 8][Math.floor(rnd() * 3)] });
      this.gullT += 26 + rnd() * 22;
    }
  }

  // In the open sea: a whale far away, every half minute or so.
  scheduleWhales(until, rnd = Math.random) {
    while (this.whaleT < until) {
      if (!this.sea) {
        this.whaleT = until;
        return;
      }
      whaleCall(this.ctx, this.whaleOut, this.whaleT, { note: [0, 1, -1][Math.floor(rnd() * 3)], gain: 0.1 });
      this.whaleT += 24 + rnd() * 20;
    }
  }

  setScene(kind) {
    const sea = kind === 'ocean';
    if (sea && !this.sea && this.started) this.whaleT = this.ctx.currentTime + 6; // the first one soon after arriving
    this.sea = sea;
    const bay = kind === 'bay';
    if (bay === this.bay) return;
    this.bay = bay;
    if (!this.started) return;
    if (bay) this.enterBay(this.ctx.currentTime);
    else this.leaveBay(this.ctx.currentTime);
  }

  // Random little groups of bubbles up to time `until` (the tests also render this offline).
  scheduleBubbles(until, rnd = Math.random) {
    while (this.bubbleT < until) {
      if (rnd() < 0.28) {
        const n = 1 + Math.floor(rnd() * 3);
        for (let i = 0; i < n; i++) {
          bloop(this.ctx, this.bubbleOut, this.bubbleT + i * 0.08, { note: 10 + Math.floor(rnd() * 4), gain: 0.08, short: true });
        }
      }
      this.bubbleT += 0.9;
    }
  }

  // A little lullaby on the music box now and then — only at night. A gentle walk up and
  // down the pentatonic scale that comes home to C at the end.
  scheduleMusic(until, rnd = Math.random) {
    while (this.musicT < until) {
      if (!this.nightOn) {
        this.musicT = until;
        return;
      }
      let step = 7 + Math.floor(rnd() * 3);
      let t = this.musicT;
      const n = 6 + Math.floor(rnd() * 5);
      for (let i = 0; i < n; i++) {
        musicBox(this.ctx, this.musicOut, t, { note: step, gain: 0.09 });
        if (rnd() < 0.3) musicBox(this.ctx, this.musicOut, t, { note: step - 2, gain: 0.04 });
        t += (i % 4 === 3 ? 0.78 : 0.44) * (0.94 + rnd() * 0.12);
        step = clampStep(step + [-2, -1, -1, 1, 1, 2][Math.floor(rnd() * 6)]);
      }
      musicBox(this.ctx, this.musicOut, t + 0.1, { note: step >= 8 ? 10 : 5, gain: 0.08 });
      this.musicT = t + 22 + rnd() * 16;
    }
  }

  setNight(on) {
    this.nightOn = on;
    if (!this.started) return;
    const t = this.ctx.currentTime;
    if (on) this.musicT = t + 3.5; // the first lullaby soon after nightfall
    const k = on ? Math.pow(2, -2 / 12) : 1;
    for (const d of this.drone) d.o.frequency.setTargetAtTime(d.base * k, t, 1.2);
    this.filter.frequency.setTargetAtTime(on ? 300 : 420, t, 1.2);
  }
}
