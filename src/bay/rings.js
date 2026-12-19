// The rings of the dolphin bay: three bright hoops that stand upright in the water. A finger
// can drag one up into the air and let it go gently — then it stays hanging there, and a
// dolphin leaps through it (see show.js); after the leap it sinks down again and floats.
// Thrown, tapped or knocked about it is a toy like any other: it flies, falls and splashes.
//
// The bay is seen from the side, so a hoop a dolphin can leap through stands across the
// picture. It is drawn turned a little towards the child — a tall oval — with its front half
// in front of the dolphin and its back half behind it.
//
// (Nothing here runs when the module is loaded: the geometry is built the first time a ring
// is made, and never with random numbers — the reef and the sea must start exactly as before.)

import * as THREE from 'three';
import { Spring } from '../util/math.js';
import { Body } from './physics.js';
import { colorize } from './things.js';
import { TUNE } from './tuning.js';
import { SHAPE } from '../particles/fx.js';

const COLORS = ['#ff4b4b', '#ffd23f', '#3fa9ff'];
const TURN = 0.95; // how far it is turned away from facing the child (rad): a tall oval
const TUBE = 0.17;
const WIDE = Math.cos(TURN); // how wide the oval is drawn, as a part of its height

const geometries = new Map();
function geometryFor(index) {
  const key = index % COLORS.length;
  if (!geometries.has(key)) {
    const R = TUNE.ringRadius;
    const color = COLORS[key];
    // eight fields round the ring, the ring's own colour and white in turn (a swim ring) —
    // six segments to a field, so every field ends cleanly on a segment's edge
    const geo = colorize(new THREE.TorusGeometry(R, TUBE, 12, 48), (p) => (Math.floor(((Math.atan2(p.y, p.x) + Math.PI) / (Math.PI * 2)) * 8) % 2 ? '#ffffff' : color));
    geo.rotateY(TURN);
    geo.computeBoundingSphere();
    geometries.set(key, geo);
  }
  return geometries.get(key);
}

export class Ring {
  constructor(index, material) {
    this.index = index;
    const R = TUNE.ringRadius;
    // a little rim at the top and at the bottom (toys bump into those), a heavy bottom as a
    // keel, and in the middle a float that nothing bumps into: it carries the ring, upright
    // and half way down in the water
    this.body = new Body({
      type: 'ring',
      circles: [
        { x: 0, y: R, r: TUBE, m: 0.08, b: 0 },
        { x: 0, y: 0, r: 0.42, m: 0.37, b: 1, ghost: true },
        { x: 0, y: -R, r: TUBE, m: 0.55, b: 0 },
      ],
      mass: 0.8,
      density: 0.5,
      bounce: 0.3,
      airDrag: 0.03,
      righting: 7,
      spinDrag: 1.6,
    });
    this.body.group = 1; // dolphins and fish swim and leap through it
    this.body.ring = this;
    this.mesh = new THREE.Mesh(geometryFor(index), material);
    this.squash = new Spring(1, 220, 9);
    // 'afloat': a toy like any other | 'aloft': hanging in the air, waiting for a dolphin |
    // 'sinking': gently down again after the leap
    this.state = 'afloat';
    this.wasAloft = false; // (when a finger took hold of it)
    this.aloftT = 0; // how long it has hung there
    this.stillT = 0; // …and how long it has hung still
    this.misses = 0; // leaps that went wrong
    this.twinkle = 0;
    this.phase = index * 2.1;
    this.sync(0);
  }

  get id() {
    return `ring-${this.index}`;
  }

  get type() {
    return 'ring';
  }

  // The middle of the ring (the body itself is measured from its heavy bottom).
  get cx() {
    return this.body.modelX();
  }

  get cy() {
    return this.body.modelY();
  }

  // Is the finger on the ring — the oval as it is drawn, hole and all?
  hit(p) {
    const dx = (p.x - this.cx) / (TUNE.ringRadius * WIDE + 0.35);
    const dy = (p.y - this.cy) / (TUNE.ringRadius + 0.3);
    return dx * dx + dy * dy <= 1;
  }

  // Where a finger catches it: round its middle.
  pickAt(out) {
    out.x = this.cx;
    out.y = this.cy;
    out.r = TUNE.ringRadius + TUBE;
    return out;
  }

  // How far its lowest point is above the water.
  clearOf(water) {
    return this.cy - TUNE.ringRadius - water.heightAt(this.cx);
  }

  // A bump, a tap or a dolphin flying through: it gives a little.
  boing(strength = 1) {
    this.squash.kick(-3 * strength);
  }

  // A finger takes hold: in the hand it is a ring like any other thing.
  grabbed() {
    this.wasAloft = this.state === 'aloft';
    this.state = 'afloat';
  }

  // Let go gently up in the air: there it stays.
  hang() {
    this.state = 'aloft';
    this.aloftT = 0;
    this.stillT = 0;
    this.misses = 0;
  }

  // Down again, gently.
  sink() {
    if (this.state === 'aloft') this.state = 'sinking';
  }

  // Its own little will: hanging, or sinking down. (`glide`: move slowly to where a dolphin
  // can leap through it — not right at an edge, not higher than a dolphin can leap.)
  think(t, dt, bay, glide) {
    const b = this.body;
    b.ax = 0;
    b.ay = 0;
    b.alpha = 0;
    if (b.held || this.state === 'afloat') return;
    const g = TUNE.gravity;
    if (b.sub > 0.08) {
      // back in the water: a toy again
      this.state = 'afloat';
      return;
    }
    // upright, whatever it does
    b.alpha = -Math.sin(b.a) * 40 - b.w * 10;
    if (this.state === 'sinking') {
      b.ay = g * 0.8 - b.vy * 1.6;
      b.ax = -b.vx * 2;
      return;
    }
    // hanging: no weight, and whatever speed it has dies away; a slow bob — and a twinkle
    // now and then, so it shows that it hangs there by a little magic
    this.aloftT += dt;
    this.twinkle -= dt;
    if (this.twinkle <= 0) {
      // (two at a time, on opposite sides, walking round the ring)
      this.twinkle = 0.22;
      for (let k = 0; k < 2; k++) {
        const a = t * 2.4 + this.phase + k * Math.PI;
        bay.fx.spawn(SHAPE.SPARKLE, this.cx + Math.cos(a) * TUNE.ringRadius * WIDE * 1.15, this.cy + Math.sin(a) * TUNE.ringRadius * 1.08, 0.8, { vy: 0.25, life: 0.9, size: 0.5, drag: 2, color: '#fff3a8' });
      }
    }
    this.stillT = Math.hypot(b.vx, b.vy) < 0.6 ? this.stillT + dt : 0;
    b.ax = -b.vx * 7;
    b.ay = g - b.vy * 7 + Math.sin(t * 1.8 + this.phase) * 0.5;
    if (glide) {
      const R = TUNE.ringRadius;
      const inner = bay.inner;
      const x = Math.min(Math.max(this.cx, inner.xMin + TUNE.jumpRoom), inner.xMax - TUNE.jumpRoom);
      const y = Math.min(Math.max(this.cy, R + 0.7), Math.min(TUNE.jumpMaxY, inner.yMax - R - 0.4));
      b.ax += (x - this.cx) * 9;
      b.ay += (y - this.cy) * 9;
      if (Math.abs(x - this.cx) + Math.abs(y - this.cy) > 0.15) this.stillT = 0; // (still on its way)
    }
  }

  sync(dt) {
    const s = Math.min(Math.max(this.squash.update(dt), 0.75), 1.25);
    this.mesh.position.set(this.cx, this.cy, 0);
    this.mesh.rotation.z = this.body.a;
    this.mesh.scale.set(1, s, 1 / s);
  }
}
