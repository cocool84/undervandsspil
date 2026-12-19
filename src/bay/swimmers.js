// The little fish of the dolphin bay: real reef fish (a Fish with one of the four fish
// shapes, in random colours), but small, and moved by the bay's physics like everything else
// here. They drop out of a cloud or a gull's beak, splash in and swim about under water by
// pushing themselves along; a finger can pick one up and throw it, and in the air it flaps
// about. When there are too many, the oldest waves goodbye and swims out to the side.

import * as THREE from 'three';
import { Fish, wrapAngle } from '../fish/fish.js';
import { randomDNA } from '../fish/dna.js';
import { clamp, damp } from '../util/math.js';
import { Body } from './physics.js';
import { TUNE } from './tuning.js';

const _look = new THREE.Vector3();
let born = 0;

export class Swimmer {
  constructor(dna = randomDNA('wand')) {
    this.fish = new Fish(dna);
    const f = this.fish;
    // every shape about as big as the others (a long, thin fish is longer than a round one),
    // and small beside the dolphins
    const def = f.meta.def;
    const s = TUNE.fishLength / (0.5 * def.len + 1.2 * def.H);
    f.size = s;
    f.mesh.scale.setScalar(s);
    f.radius = f.meta.radius * s;
    const L = TUNE.fishLength;
    this.body = new Body({
      type: 'fish',
      circles: [
        { x: 0.16 * L, y: 0, r: 0.27 * L, m: 1 },
        { x: -0.22 * L, y: 0, r: 0.17 * L, m: 0.45 },
      ],
      mass: 0.4,
      density: 0.96,
      bounce: 0.3,
      airDrag: 0.03,
      waterDrag: 0.8,
      spinDrag: 0.6,
    });
    this.body.group = 1; // swimmers glide through each other and the dolphins
    this.body.swimmer = this;
    this.born = born++;
    this.lane = 0.5 + (this.born % 4) * 0.12; // in front of the dolphins, a hair apart from each other
    this.z = this.lane;
    this.dir = Math.random() < 0.5 ? 1 : -1;
    this.depth = -1.2 - Math.random() * 2.2;
    this.speed = 1.4 + Math.random() * 0.9;
    this.nextTurn = 2 + Math.random() * 4;
    this.phase = Math.random() * 10;
    this.turn = 0; // turning round: shown, not simulated (as the dolphins do)
    this.roll = 0;
    this.swim = 0.6;
    this.leaving = 0; // on its way out of the picture: −1 | 1
    this.carried = false; // in a dolphin's mouth for a moment (out of the physics meanwhile)
    this.aboveT = 0; // how long a finger has held it up over the water
  }

  get mesh() {
    return this.fish.mesh;
  }

  get id() {
    return this.fish.dna.id;
  }

  get type() {
    return 'fish';
  }

  // (under water it never wins over a world bubble, see play.js)
  get swims() {
    return true;
  }

  // A bump or a tap: eyes pop, a happy wriggle.
  boing(strength = 1) {
    this.fish.eyePop.kick(2 * strength);
    this.fish.happy.target = 0.9;
    this.fish.giggleT = 0.5;
  }

  // Time to go: wave goodbye and swim out to the nearer side.
  leave(mid) {
    this.leaving = this.body.x >= mid ? 1 : -1;
    this.body.washed = this.leaving; // (the cushion on that side lets it through)
    this.dir = this.leaving;
    this.fish.happy.target = 1;
    this.fish.giggleT = 1;
  }

  // `shoal` and `big`: the other little fish and the dolphins (it keeps a little apart).
  think(t, dt, bounds, floorAt, shoal = [], big = []) {
    const b = this.body;
    const f = this.fish;
    b.ax = 0;
    b.ay = 0;
    b.alpha = 0;
    if (b.held) {
      // in the hand: level, the right way up (not dangling by its tail like a caught fish),
      // with a quick, happy wriggle
      this.swim = 2;
      const level = this.dir > 0 ? 0 : Math.PI;
      b.alpha = wrapAngle(level + Math.sin(t * 9 + this.phase) * 0.22 - b.a) * 70 - b.w * 14;
      f.happy.target = 0.9;
      return;
    }
    if (b.sub < 0.25) {
      // in the air (or on top of something): it flaps about
      this.swim = 1.8;
      b.alpha = Math.sin(t * 19 + this.phase) * 55 * (1 - b.sub * 4);
      return;
    }
    const mid = (bounds.xMin + bounds.xMax) / 2;
    const half = (bounds.xMax - bounds.xMin) / 2;
    let speed = this.speed;
    if (this.leaving) {
      this.dir = this.leaving;
      speed = 4.5;
    } else {
      this.nextTurn -= dt;
      const edge = Math.abs(b.x - mid) > half - 1.2;
      if (this.nextTurn <= 0 || edge) {
        if (edge) this.dir = b.x > mid ? -1 : 1;
        else if (Math.random() < 0.4) this.dir = -this.dir;
        this.nextTurn = 2.5 + Math.random() * 4.5;
        this.depth = -0.9 - Math.random() * Math.max(Math.min(-floorAt(b.x) - 1.8, 3.4), 0.3);
      }
    }
    // not on top of each other: whoever is right over or under another swimmer moves a
    // little further up or down
    if (!this.leaving) {
      for (const o of shoal) {
        if (o === this) continue;
        const dx = o.body.x - b.x;
        const dy = o.body.y - b.y;
        if (Math.abs(dx) < 0.9 && Math.abs(dy) < 0.6) this.depth += (dy > 0 || (dy === 0 && o.born > this.born) ? -1 : 1) * dt * 0.9;
      }
      for (const o of big) {
        const dx = o.body.x - b.x;
        const dy = o.body.y - b.y;
        if (Math.abs(dx) < 1.5 && Math.abs(dy) < 0.7) this.depth += (dy > 0 ? -1 : 1) * dt * 1.2;
      }
      this.depth = Math.min(this.depth, -0.7);
    }
    const ty = Math.max(this.depth + Math.sin(t * 1.3 + this.phase) * 0.25, floorAt(b.x) + 0.6);
    const vx = this.dir * speed;
    const vy = clamp((ty - b.y) * 1.6, -speed, speed);
    const push = this.leaving ? 5 : 3;
    b.ax = (vx - b.vx) * push * b.sub;
    b.ay = (vy - b.vy) * push * b.sub + TUNE.gravity * (1 - 1 / b.density) * b.sub; // (it holds its own depth)
    // the nose points where it is heading; to go the other way the body is mirrored, and the
    // swing round towards the child is only shown (see render)
    if (Math.cos(b.a) * this.dir < 0 && Math.abs(this.turn) < 0.3) {
      b.a = wrapAngle(Math.PI - b.a);
      b.w = -b.w;
      this.turn = this.dir < 0 ? Math.PI : -Math.PI;
      this.roll = this.dir < 0 ? Math.PI : 0;
    }
    const pitch = clamp(Math.atan2(b.vy, Math.max(Math.abs(b.vx), 1)), -0.7, 0.7);
    const want = this.dir > 0 ? pitch : Math.PI - pitch;
    b.alpha = (wrapAngle(want - b.a) * 30 - b.w * 9) * b.sub;
    this.swim = clamp(Math.hypot(b.vx, b.vy) / 1.8, 0.4, 2);
  }

  render(t, dt, camera) {
    const b = this.body;
    const f = this.fish;
    // belly down, whichever way it swims
    const upside = Math.cos(b.a) < 0;
    this.roll = damp(this.roll, upside ? Math.PI : 0, b.sub < 0.25 ? 3 : 8, dt);
    this.turn = damp(this.turn, 0, 6, dt);
    if (Math.abs(this.turn) < 0.01) this.turn = 0;
    const yaw = this.turn - 0.3 * Math.cos(b.a) * (1 - Math.abs(Math.sin(b.a)) * 0.6);
    _look.copy(camera.position);
    f.vel.set(b.vx, b.vy, 0);
    f.display(t, dt, camera, { yaw, pitch: b.a, roll: this.roll, look: _look, swim: this.swim });
    f.pos.set(b.modelX(), b.modelY(), this.z);
    if (!b.held) f.happy.target = Math.max(f.happy.target * 0.995, 0.3);
  }

  dispose() {
    this.fish.dispose();
  }
}
