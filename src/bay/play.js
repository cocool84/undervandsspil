// Fingers in the dolphin bay: every finger can take hold of one thing — a dolphin, the ball,
// the duck, the buoy, a little fish — drag it about and throw it with the finger's own speed.
// Several fingers at once, so two children can each pull their own thing. A short tap makes
// the thing hop; a tap on a cloud shakes something out of it, a tap on the gull makes it let
// go; a tap on the water makes waves, under it bubbles, in the sky a sparkle.

import * as THREE from 'three';
import { TUNE } from './tuning.js';

// (how generously a finger catches, tap or drag, and the throw are set in tuning.js)
const _p = new THREE.Vector3();
const _q = new THREE.Vector3();
const _at = { x: 0, y: 0, r: 0 };

export class BayPlay {
  constructor(bay) {
    this.bay = bay;
    this.pointers = new Map();
    this.last = null; // what the last touch took hold of or hit (for tests)
  }

  // Where a finger is on the play plane.
  toWorld(cx, cy, out) {
    return this.bay.rig.screenToPlaneZ((cx / window.innerWidth) * 2 - 1, -(cy / window.innerHeight) * 2 + 1, 0, out);
  }

  // The thing under a finger — generously: small fingers, moving targets.
  pick(cx, cy) {
    const camera = this.bay.core.camera;
    const w = window.innerWidth;
    const h = window.innerHeight;
    let best = null;
    let bestScore = 1;
    for (const item of this.bay.actors()) {
      const b = item.body;
      if (b.held) continue;
      // (a ring is caught round its middle, not round its heavy bottom)
      const at = item.pickAt ? item.pickAt(_at) : null;
      const x = at ? at.x : b.x;
      const y = at ? at.y : b.y;
      const r = at ? at.r : b.radius;
      _p.set(x, y, 0).project(camera);
      _q.set(x + r, y, 0).project(camera);
      const sx = (_p.x * 0.5 + 0.5) * w;
      const sy = (-_p.y * 0.5 + 0.5) * h;
      const reach = Math.max(Math.abs(_q.x - _p.x) * 0.5 * w * TUNE.pickReach, TUNE.pickMin);
      const score = Math.hypot(cx - sx, cy - sy) / reach;
      if (score < bestScore) {
        bestScore = score;
        best = item;
      }
    }
    return best;
  }

  // Does something lie right under the finger that must win over a world bubble (see hud.js)?
  // The toys, whatever another finger holds, and anything in the air or at the surface —
  // measured by its real size, not the generous reach. Not what swims under water: with
  // three dolphins and a shoal of fish there would nearly always be one behind a bubble.
  wins(cx, cy) {
    const p = this.toWorld(cx, cy, _p);
    for (const item of this.bay.actors()) {
      const b = item.body;
      if (item.swims && !b.held && b.sub > 0.45) continue;
      if (item.hit) {
        if (item.hit(p)) return true;
        continue;
      }
      b.place();
      for (const c of b.circles) if (Math.hypot(p.x - c.wx, p.y - c.wy) <= c.r) return true;
    }
    return false;
  }

  // Is the finger really on this thing (not just within the generous reach)?
  touches(item, p) {
    if (item.hit) return item.hit(p); // (a ring: the oval as it is drawn, hole and all)
    const b = item.body;
    b.place();
    for (const c of b.circles) if (Math.hypot(p.x - c.wx, p.y - c.wy) <= c.r * 1.1) return true;
    return false;
  }

  // What a touch at (cx, cy) goes for: a thing ({ item }), the gull or a cloud ({ sky }), or
  // nothing. A finger on a cloud or on the gull means the cloud or the gull — unless it is
  // really on a thing: what has just dropped out of a cloud is still close to it, and a
  // child tapping the cloud again must not catch that by its generous reach.
  target(cx, cy) {
    const item = this.grabs < TUNE.maxGrabs ? this.pick(cx, cy) : null;
    const p = this.toWorld(cx, cy, _p);
    if (item && this.touches(item, p)) return { item };
    const sky = this.bay.sceneryAt(cx, cy);
    if (sky) return { sky };
    return item ? { item } : {};
  }

  // What would a touch here take hold of or hit? (No side effects; also used by the tests.)
  classify(cx, cy) {
    const { item, sky } = this.target(cx, cy);
    if (item) return item.type;
    if (sky) return sky.type;
    this.toWorld(cx, cy, _p);
    const level = this.bay.water.heightAt(_p.x);
    if (Math.abs(_p.y - level) < 0.55) return 'surface';
    return _p.y < level ? 'water' : 'sky';
  }

  get grabs() {
    let n = 0;
    for (const g of this.pointers.values()) if (g.item) n++;
    return n;
  }

  down(id, cx, cy) {
    const bay = this.bay;
    const now = performance.now();
    const { item, sky } = this.target(cx, cy);
    const p = this.toWorld(cx, cy, _p);
    if (item) {
      bay.physics.grab(item.body, id, p.x, p.y);
      bay.physics.moveGrab(item.body, p.x, p.y);
      this.pointers.set(id, { item, sx: cx, sy: cy, at: now, moved: false, samples: [{ t: now, x: p.x, y: p.y }] });
      bay.onGrab(item);
      this.last = { type: item.type, id: item.id };
      return;
    }
    this.pointers.set(id, { item: null, x: p.x, y: p.y });
    if (sky) {
      this.last = { type: bay.tapScenery(sky) };
      return;
    }
    this.last = { type: bay.tapEmpty(p, cx, cy) };
  }

  move(id, cx, cy) {
    const g = this.pointers.get(id);
    if (!g) return;
    const p = this.toWorld(cx, cy, _p);
    if (!g.item) {
      // a finger gliding through the water stirs it
      this.bay.stir(g.x, g.y, p.x, p.y);
      g.x = p.x;
      g.y = p.y;
      return;
    }
    const body = g.item.body;
    if (!body.held || body.held.id !== id) return;
    if (Math.hypot(cx - g.sx, cy - g.sy) > TUNE.tapPx) g.moved = true;
    this.bay.physics.moveGrab(body, p.x, p.y);
    const now = performance.now();
    g.samples.push({ t: now, x: p.x, y: p.y });
    while (g.samples.length > 2 && now - g.samples[0].t > 180) g.samples.shift();
  }

  up(id) {
    const g = this.pointers.get(id);
    if (!g) return;
    this.pointers.delete(id);
    if (!g.item) return;
    const bay = this.bay;
    const body = g.item.body;
    if (!body.held || body.held.id !== id) return;
    const now = performance.now();
    if (!g.moved && now - g.at < TUNE.tapMs) {
      bay.physics.release(body);
      bay.onTap(g.item);
      return;
    }
    // the finger's speed over its last moment on the glass (none if it stood still first)
    const last = g.samples[g.samples.length - 1];
    let first = last;
    for (const s of g.samples) {
      if (last.t - s.t <= TUNE.throwWindow) {
        first = s;
        break;
      }
    }
    let vx = 0;
    let vy = 0;
    const span = (last.t - first.t) / 1000;
    if (span > 0.012 && now - last.t < 130) {
      vx = ((last.x - first.x) / span) * TUNE.throwScale;
      vy = ((last.y - first.y) / span) * TUNE.throwScale;
    }
    bay.physics.release(body, vx, vy);
    bay.onThrow(g.item, Math.hypot(body.vx, body.vy));
  }

  // A finger lets go of what it holds without anybody lifting it: a dolphin has taken the
  // fish out of the hand. The finger is still on the glass — from now on it just stirs the
  // water, and lifting it later is neither a tap nor a throw.
  drop(item) {
    const body = item.body;
    for (const g of this.pointers.values()) {
      if (g.item !== item) continue;
      g.item = null;
      g.x = body.x;
      g.y = body.y;
    }
    if (body.held) this.bay.physics.release(body);
  }

  // Off to another world, or a bubble curtain on its way: every finger lets go.
  releaseAll() {
    for (const g of this.pointers.values()) {
      if (g.item && g.item.body.held) this.bay.physics.release(g.item.body);
    }
    this.pointers.clear();
    for (const item of this.bay.actors()) if (item.body.held) this.bay.physics.release(item.body);
  }
}
