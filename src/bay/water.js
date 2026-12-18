// The water surface of the dolphin bay as a wave simulation: a row of columns, each a little
// spring pulling back to rest and tied to its neighbours, so a push runs out as waves. On top
// lies a slow swell — and, when the bay gets too full, one big friendly wave that rolls
// through and washes the oldest toys away. Plain numbers only (no three.js), so the physics
// and the tests can use it directly.

const SPEED = 6.5; // how fast waves travel (units/s)
const SPRING = 5.0; // pull back to rest
const DAMPING = 0.85; // waves calm down within a few seconds
const SPONGE = 7.0; // extra damping outside the picture: waves run out instead of bouncing back
const MAX_H = 2.2;

export const WASH = { speed: 8.5, height: 1.55, width: 2.3 };

export class Water {
  constructor(columns = 128) {
    this.n = columns;
    this.h = new Float32Array(columns); // height over rest
    this.v = new Float32Array(columns); // vertical speed
    this.acc = new Float32Array(columns);
    this.surface = new Float32Array(columns); // what is drawn: waves + swell + the big wave
    this.x0 = -14;
    this.x1 = 14;
    this.dx = (this.x1 - this.x0) / (columns - 1);
    this.viewMin = -10;
    this.viewMax = 10;
    this.t = 0;
    this.wave = null; // the big wave: { x, dir }
  }

  // The stretch of water we simulate (the picture plus a margin on each side).
  setSpan(viewMin, viewMax, margin = 4) {
    if (viewMin === this.viewMin && viewMax === this.viewMax) return;
    this.viewMin = viewMin;
    this.viewMax = viewMax;
    this.x0 = viewMin - margin;
    this.x1 = viewMax + margin;
    this.dx = (this.x1 - this.x0) / (this.n - 1);
    this.h.fill(0);
    this.v.fill(0);
  }

  columnX(i) {
    return this.x0 + i * this.dx;
  }

  // ---------------------------------------------------------------- the calm swell

  swell(x, t = this.t) {
    return 0.075 * Math.sin(0.5 * x + 0.85 * t) + 0.04 * Math.sin(1.25 * x - 1.35 * t + 1.7);
  }

  swellVel(x, t = this.t) {
    return 0.075 * 0.85 * Math.cos(0.5 * x + 0.85 * t) - 0.04 * 1.35 * Math.cos(1.25 * x - 1.35 * t + 1.7);
  }

  swellSlope(x, t = this.t) {
    return 0.075 * 0.5 * Math.cos(0.5 * x + 0.85 * t) + 0.04 * 1.25 * Math.cos(1.25 * x - 1.35 * t + 1.7);
  }

  // ---------------------------------------------------------------- the big wave

  // A big wave rolls in from one side (dir 1: left to right) and out at the other.
  wash(dir = 1) {
    this.wave = { dir, x: dir > 0 ? this.viewMin - 3 * WASH.width : this.viewMax + 3 * WASH.width };
  }

  get washing() {
    return this.wave !== null;
  }

  // Height of the big wave at x: it swells up as it comes in and sinks away as it leaves.
  hump(x) {
    const w = this.wave;
    if (!w) return 0;
    const d = (x - w.x) / WASH.width;
    if (d > 3.5 || d < -3.5) return 0;
    const span = this.viewMax - this.viewMin;
    const k = (w.dir > 0 ? w.x - this.viewMin : this.viewMax - w.x) / span; // 0 coming in … 1 gone
    const rise = Math.min(1, Math.max(0, (k + 0.25) / 0.3)) * Math.min(1, Math.max(0, (1.3 - k) / 0.3));
    return WASH.height * rise * Math.exp(-d * d);
  }

  humpSlope(x) {
    const w = this.wave;
    if (!w) return 0;
    return (-2 * (x - w.x) * this.hump(x)) / (WASH.width * WASH.width);
  }

  // ---------------------------------------------------------------- reading the surface

  sample(arr, x) {
    const f = (x - this.x0) / this.dx;
    if (f <= 0) return arr[0];
    if (f >= this.n - 1) return arr[this.n - 1];
    const i = Math.floor(f);
    return arr[i] + (arr[i + 1] - arr[i]) * (f - i);
  }

  // Height of the water at x (rest level 0).
  heightAt(x) {
    return this.sample(this.h, x) + this.swell(x) + this.hump(x);
  }

  // How fast the surface moves up or down at x.
  velAt(x) {
    const w = this.wave;
    return this.sample(this.v, x) + this.swellVel(x) + (w ? -w.dir * WASH.speed * this.humpSlope(x) : 0);
  }

  slopeAt(x) {
    const d = this.dx;
    return (this.sample(this.h, x + d) - this.sample(this.h, x - d)) / (2 * d) + this.swellSlope(x) + this.humpSlope(x);
  }

  // Push the water at x: `impulse` is a change of speed (negative pushes it down), spread
  // over about `width`.
  disturb(x, width, impulse) {
    if (!Number.isFinite(x) || !Number.isFinite(impulse)) return;
    const w = Math.max(width, this.dx * 1.2);
    const from = Math.max(0, Math.floor((x - 2.5 * w - this.x0) / this.dx));
    const to = Math.min(this.n - 1, Math.ceil((x + 2.5 * w - this.x0) / this.dx));
    for (let i = from; i <= to; i++) {
      const d = (this.columnX(i) - x) / w;
      this.v[i] += impulse * Math.exp(-d * d);
    }
  }

  // How much the waves are moving (the swell not counted): 0 is a mirror.
  get energy() {
    let e = 0;
    for (let i = 0; i < this.n; i++) e += this.h[i] * this.h[i] * SPRING + this.v[i] * this.v[i];
    return e / this.n;
  }

  // ---------------------------------------------------------------- one step

  step(dt) {
    this.t += dt;
    const { h, v, acc, n } = this;
    const c2 = (SPEED * SPEED) / (this.dx * this.dx);
    for (let i = 0; i < n; i++) {
      const left = h[i > 0 ? i - 1 : i];
      const right = h[i < n - 1 ? i + 1 : i];
      acc[i] = c2 * (left + right - 2 * h[i]) - SPRING * h[i];
    }
    for (let i = 0; i < n; i++) {
      const x = this.columnX(i);
      const out = Math.max(this.viewMin - x, x - this.viewMax, 0);
      const damping = DAMPING + SPONGE * Math.min(out / 3, 1);
      v[i] = (v[i] + acc[i] * dt) * Math.exp(-damping * dt);
      let y = h[i] + v[i] * dt;
      if (!(y > -MAX_H && y < MAX_H)) {
        // never let a wave run away (or a bad number spread)
        y = Number.isFinite(y) ? Math.max(-MAX_H, Math.min(MAX_H, y)) : 0;
        v[i] = 0;
      }
      h[i] = y;
    }
    const w = this.wave;
    if (w) {
      w.x += w.dir * WASH.speed * dt;
      // a little chop behind the crest
      this.disturb(w.x - w.dir * WASH.width * 1.4, 1.0, Math.sin(this.t * 9) * 1.6 * dt * this.hump(w.x));
      if (w.dir > 0 ? w.x > this.viewMax + 3.5 * WASH.width : w.x < this.viewMin - 3.5 * WASH.width) this.wave = null;
    }
  }

  // Once per frame: the heights to draw, column by column.
  refresh() {
    for (let i = 0; i < this.n; i++) {
      const x = this.columnX(i);
      this.surface[i] = this.h[i] + this.swell(x) + this.hump(x);
    }
    return this.surface;
  }
}
