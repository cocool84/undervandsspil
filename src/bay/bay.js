// The dolphin bay — the third world. Seen from the side, the picture is cut along the water
// line: sky, sun and an island with a lighthouse above, clear water and a sandy floor below.
// Nothing is tapped here: everything is dragged and thrown. A dolphin, a beach ball, a rubber
// duck and a buoy are bodies in a little physics world (see physics.js) with real waves (see
// water.js); fingers pull them about (see play.js). The feed button drops a new toy from the
// sky — and when the bay is full, a big wave washes the oldest ones away.
// It has the parts the app expects of a world (scene, update, applyTier), but no School.

import * as THREE from 'three';
import { WORLD } from '../config.js';
import { mulberry32 } from '../util/rng.js';
import { clamp } from '../util/math.js';
import { U } from '../core/uniforms.js';
import { setTerrain, sandHeight } from '../world/sand.js';
import { Bubbles } from '../particles/bubbles.js';
import { Fx, SHAPE } from '../particles/fx.js';
import { SEA_STARTERS } from '../fish/dna.js';
import { Water } from './water.js';
import { WaterMesh } from './watermesh.js';
import { Physics, GRAVITY } from './physics.js';
import { Thing, TOY_TYPES, createThingMaterial } from './things.js';
import { Dolphin } from './dolphin.js';
import { BayPlay } from './play.js';
import { createScenery, SKY } from './scenery.js';

export const MAX_TOYS = 8;
const WASH_COUNT = 3; // how many of the oldest toys the big wave takes
// The cushions that send things back start well inside the picture (fractions of its width
// and height — but never less than `least` units, which is what the hardest throw needs to
// be caught), so nothing is dragged right out to the edge of the screen, where the iPad's own
// swipes take over. The sandy floor lies above the bottom zone.
export const INSET = { side: 0.06, top: 0.09, bottom: 0.115, least: 1.25 };

const _p = new THREE.Vector3();
const _v = new THREE.Vector3();

export class Bay {
  constructor(core, rig, { scene, caustics, app }) {
    this.kind = 'bay';
    this.surfaceY = 0; // the water line
    this.air = true; // there is air above it
    this.core = core;
    this.rig = rig;
    this.scene = scene;
    this.caustics = caustics; // shared light net
    this.app = app;
    setTerrain('bay');
    const r = mulberry32(WORLD.layoutSeed + 23);

    this.scenery = createScenery(r);
    this.water = new Water(128);
    this.waterMesh = new WaterMesh(this.water, SKY);
    this.bubbles = new Bubbles();
    this.fx = new Fx();
    scene.add(...this.scenery.objects, ...this.waterMesh.objects, ...this.bubbles.objects, ...this.fx.objects);

    // the floor along the play plane (measured from the height the seabed is set to)
    this.floor = new Float32Array(81);
    for (let i = 0; i < this.floor.length; i++) this.floor[i] = sandHeight(i - 40, 0);
    this.floorY = -5.6;

    this.physics = new Physics(this.water);
    this.physics.floorAt = (x) => this.floorAt(x);
    this.physics.onSplash = (body, x, speed, entering) => this.splash(body, x, speed, entering);
    this.physics.onHit = (a, b, speed) => this.bump(a, b, speed);
    this.physics.onBump = (body, speed) => this.thud(body, speed);
    this.inner = this.physics.bounds;
    this.view = { xMin: -9.8, xMax: 9.8, yMin: -7.1, yMax: 6.5 };
    this.frame = null;

    this.stats = { splashes: 0, tricks: 0, hops: 0, hits: 0, dropped: 0, washes: 0, washed: 0 };
    this.toyMaterial = createThingMaterial(0.6);
    this.toys = [];
    this.dropIndex = 0;
    this.washing = null;
    this.bubbleT = 1;
    this.play = new BayPlay(this);
    this.layout();

    // to begin with: the dolphin, a ball, a duck and a buoy
    const w = this.view.xMax - this.view.xMin;
    this.dolphin = null;
    this.setDolphin(this.dolphinDNA());
    this.dolphin.body.x = -w * 0.04;
    this.dolphin.body.y = -2;
    this.addToy('ball', -w * 0.26, 0.4);
    this.addToy('duck', w * 0.1, 0.2);
    this.addToy('buoy', w * 0.3, -0.2);
  }

  // ---------------------------------------------------------------- who is here

  // The dolphin the children painted last in the open sea — or the sea's own dolphin.
  dolphinDNA() {
    const own = (this.app.populations?.ocean?.own ?? []).filter((d) => d.shape === 4);
    return own.length ? own[own.length - 1] : SEA_STARTERS[0];
  }

  setDolphin(dna) {
    const old = this.dolphin;
    if (old && old.id === dna.id) return;
    const d = new Dolphin(dna);
    if (old) {
      d.body.x = old.body.x;
      d.body.y = old.body.y;
      this.physics.remove(old.body);
      this.scene.remove(old.mesh);
      old.dispose();
    }
    d.onTrick = (dolphin, flips) => {
      this.stats.tricks++;
      this.fx.love(_v.set(dolphin.body.x, dolphin.body.y + 0.4, 0.6), 4 + flips * 3);
      this.app.audio.play('animalTune', { kind: 4, trick: 'flip', base: dolphin.fish.voice }, 0.05);
    };
    this.dolphin = d;
    this.physics.add(d.body);
    this.scene.add(d.mesh);
  }

  // The newest painted dolphin is the one that plays (asked again when the sea's own
  // animals change).
  syncDolphin() {
    this.setDolphin(this.dolphinDNA());
  }

  // Coming (back) to the bay.
  enter() {
    this.play.releaseAll();
    this.syncDolphin();
  }

  actors() {
    return [...this.toys, this.dolphin];
  }

  addToy(type, x, y, variant = this.dropIndex) {
    const thing = new Thing(type, this.toyMaterial, variant);
    thing.body.x = x;
    thing.body.y = y;
    this.toys.push(thing);
    this.physics.add(thing.body);
    this.scene.add(thing.mesh);
    return thing;
  }

  removeToy(thing) {
    const i = this.toys.indexOf(thing);
    if (i >= 0) this.toys.splice(i, 1);
    this.physics.remove(thing.body);
    this.scene.remove(thing.mesh);
  }

  // ---------------------------------------------------------------- the picture and its edges

  floorAt(x) {
    const f = Math.min(Math.max(x + 40, 0), 79.999);
    const i = Math.floor(f);
    return this.floorY + this.floor[i] + (this.floor[i + 1] - this.floor[i]) * (f - i);
  }

  // Fit everything to what the camera sees on the play plane (again when the iPad is turned).
  layout() {
    const v = this.rig.plane0;
    if (v === this.frame) return; // (the camera makes a new one whenever the picture changes)
    this.frame = v;
    Object.assign(this.view, v);
    const w = v.xMax - v.xMin;
    const h = v.yMax - v.yMin;
    this.floorY = v.yMin + INSET.bottom * h;
    const side = Math.max(INSET.side * w, INSET.least);
    this.inner.xMin = v.xMin + side;
    this.inner.xMax = v.xMax - side;
    this.inner.yMax = v.yMax - Math.max(INSET.top * h, INSET.least);
    this.scenery.setFloor(this.floorY);
    this.water.setSpan(v.xMin, v.xMax);
  }

  screenUV(x, y, out = _p) {
    out.set(x, y, 0).project(this.core.camera);
    out.set(out.x * 0.5 + 0.5, clamp(out.y * 0.5 + 0.5, 0.02, 0.98), 0);
    return out;
  }

  // ---------------------------------------------------------------- the feed button

  // A new toy drops from the sky. When the bay is full, a big wave first washes the oldest
  // ones away — never one that a finger is holding.
  feed() {
    const audio = this.app.audio;
    if (this.washing) {
      audio.play('boing', { gain: 0.07 });
      return false;
    }
    if (this.toys.length < MAX_TOYS) {
      this.drop();
      return true;
    }
    const victims = this.toys
      .filter((t) => !t.body.held)
      .sort((a, b) => a.born - b.born)
      .slice(0, WASH_COUNT);
    if (!victims.length) {
      audio.play('boing', { gain: 0.07 });
      return false;
    }
    const dir = Math.random() < 0.5 ? 1 : -1;
    for (const t of victims) t.body.washed = dir;
    this.washing = { dir, victims, t: 0 };
    this.water.wash(dir);
    this.stats.washes++;
    audio.play('whoosh', { up: true, gain: 0.09, dur: 1.5 });
    audio.play('harp', { from: 4, count: 9, step: 0.09, gain: 0.05 }, 0.35);
    return true;
  }

  drop() {
    const types = TOY_TYPES;
    const type = types[this.dropIndex % types.length];
    const thing = this.addToy(type, this.inner.xMin + 1.2 + Math.random() * (this.inner.xMax - this.inner.xMin - 2.4), this.view.yMax + 1.1, Math.floor(this.dropIndex / types.length) + 1);
    this.dropIndex++;
    const b = thing.body;
    b.entering = true; // coming in over the top cushion
    b.vy = -3;
    b.w = (Math.random() - 0.5) * 5;
    b.a = (Math.random() - 0.5) * 1.2;
    this.stats.dropped++;
    this.fx.sparkles(_v.set(b.x, this.view.yMax - 0.5, 0.4), 8, 1.4, '#fff6c4');
    this.app.audio.play('plop', { note: 9 + (this.dropIndex % 4), gain: 0.1 });
    this.app.audio.play('sparkle', { from: 10, count: 4, gain: 0.035 }, 0.05);
    return thing;
  }

  // The big wave on its way: it lifts the chosen toys and carries them out of the picture.
  updateWash(dt) {
    const W = this.washing;
    if (!W) return;
    W.t += dt;
    const wave = this.water.wave;
    W.victims = W.victims.filter((t) => {
      const b = t.body;
      if (b.held || !b.washed) {
        // a finger took it: it stays
        b.washed = 0;
        b.ax = 0;
        b.ay = 0;
        return false;
      }
      const reached = !wave || (W.dir > 0 ? wave.x > b.x - 1.6 : wave.x < b.x + 1.6);
      b.ax = reached ? (W.dir * 9.5 - b.vx) * 4 : 0;
      b.ay = reached && b.y < 0.3 ? 7 : 0;
      const gone = b.x < this.view.xMin - b.radius - 0.8 || b.x > this.view.xMax + b.radius + 0.8;
      if (gone || W.t > 9) {
        this.removeToy(t);
        this.stats.washed++;
        return false;
      }
      return true;
    });
    if (!W.victims.length && !wave) {
      this.washing = null;
      if (this.toys.length < MAX_TOYS) this.drop();
    }
  }

  // ---------------------------------------------------------------- splashes, bumps and sounds

  splash(body, x, speed, entering, quiet = false) {
    const size = Math.min(body ? body.radius : 0.6, 1.3);
    const k = clamp((speed * size) / 14, 0, 1);
    const y = this.water.heightAt(x);
    if (k > 0.12 && !quiet) this.stats.splashes++;
    const n = Math.round(3 + 15 * k);
    for (let i = 0; i < n; i++) {
      this.fx.spawn(SHAPE.DOT, x + (Math.random() - 0.5) * size * 1.6, y + 0.05, 0.4 + Math.random() * 0.7, {
        vx: (Math.random() - 0.5) * (2.2 + 7 * k),
        vy: 2.4 + Math.random() * (3 + 8 * k),
        gravity: -GRAVITY * 0.9,
        drag: 0.5,
        life: 0.5 + Math.random() * 0.5,
        size: 0.13 + Math.random() * 0.2 * (0.6 + k),
        color: '#eafcff',
      });
    }
    if (entering) this.bubbles.burst(x, y - 0.5 - size * 0.4, 0, Math.round(4 + 13 * k), size * 0.5, 0.05, 0.1 + 0.12 * k);
    const uv = this.screenUV(x, y);
    this.core.finalPass.addRipple(uv.x, uv.y, U.uTime.value, 0.3 + 0.8 * k);
    const audio = this.app.audio;
    if (k > 0.3) audio.play('splash', { gain: 0.07 + 0.13 * k, bubbles: 1 + Math.round(3 * k) });
    else audio.play('bloop', { note: 6 + Math.round(k * 10), gain: 0.08 + 0.2 * k, short: true });
  }

  bump(a, b, speed) {
    const k = clamp(speed / 12, 0.15, 1);
    this.stats.hits++;
    a.thing?.boing(k);
    b.thing?.boing(k);
    if (a.dolphin || b.dolphin) (a.dolphin ?? b.dolphin).fish.eyePop.kick(1.5 * k);
    if (a.type === 'ball' || b.type === 'ball') this.app.audio.play('boing', { gain: 0.04 + 0.08 * k, base: 262 + 60 * k });
    else this.app.audio.play('tock', { note: 5 + Math.round(k * 4), gain: 0.05 + 0.06 * k });
  }

  thud(body, speed) {
    const k = clamp(speed / 12, 0.15, 1);
    body.thing?.boing(k);
    this.fx.dust(_v.set(body.x, this.floorAt(body.x) + 0.1, 0.3), 3 + Math.round(4 * k));
    this.app.audio.play('puff', { gain: 0.05 + 0.1 * k, dur: 0.3 });
  }

  // ---------------------------------------------------------------- fingers (see play.js)

  onGrab(item) {
    const audio = this.app.audio;
    audio.play('plop', { note: 6 + (item.body.id % 5), gain: 0.11 });
    item.boing?.(0.6);
    if (item === this.dolphin) {
      item.fish.eyePop.kick(2.5);
      audio.play('animalTune', { kind: 4, trick: 'jump', base: item.fish.voice, short: true }, 0.04);
    }
  }

  // A short tap: the thing hops.
  onTap(item) {
    const audio = this.app.audio;
    const b = item.body;
    this.stats.hops++;
    if (item === this.dolphin) {
      item.hop();
      this.fx.love(_v.set(b.x, b.y, 0.6), 4);
      audio.play('animalTune', { kind: 4, trick: 'jump', base: item.fish.voice });
      return;
    }
    b.vy = Math.max(b.vy, 0) + (b.sub > 0.2 ? 9 : 6.5);
    b.w += (Math.random() - 0.5) * 7;
    item.boing(1);
    this.fx.sparkles(_v.set(b.x, b.y, 0.6), 6, 1.0);
    if (item.type === 'ball') audio.play('boing', { gain: 0.11 });
    else if (item.type === 'duck') audio.play('blink', { note: 9, gain: 0.08 });
    else audio.play('bell', { note: 4, gain: 0.06 });
  }

  onThrow(item, speed) {
    if (item === this.dolphin) item.released();
    if (speed > 9) this.app.audio.play('whoosh', { up: true, gain: 0.03 + 0.04 * Math.min(speed / 24, 1), dur: 0.45 });
  }

  // A tap on nothing: waves on the surface, bubbles under water, a sparkle in the sky.
  tapEmpty(p, cx, cy) {
    const audio = this.app.audio;
    const level = this.water.heightAt(p.x);
    const time = U.uTime.value;
    const u = cx / window.innerWidth;
    const v = 1 - cy / window.innerHeight;
    if (Math.abs(p.y - level) < 0.55) {
      this.water.disturb(p.x, 0.7, -7.5);
      this.splash(null, p.x, 9, false, true);
      return 'surface';
    }
    if (p.y < level) {
      _v.set(p.x, p.y, 0.5);
      this.core.finalPass.addRipple(u, v, time, 0.8);
      this.fx.ring(_v, '#d8fbff', 0.55);
      this.bubbles.burst(p.x, p.y, 0.3, 8, 0.25, 0.05, 0.16);
      audio.play('bloop', { note: 5 + Math.round(clamp((p.y - this.floorY) / -this.floorY, 0, 1) * 8) });
      this.dolphin.curious(p.x, p.y);
      if (U.uNight.value > 0.5) this.fx.glowDots(_v, 12);
      this.app.interaction?.pushTouch(_v);
      return 'water';
    }
    this.fx.sparkles(_v.set(p.x, p.y, 0.5), 7, 0.9, '#fff6c4');
    audio.play('pling', { note: 7 + Math.round(clamp(p.y / Math.max(this.view.yMax, 1), 0, 1) * 6), gain: 0.06, decay: 0.6 });
    return 'sky';
  }

  // A finger gliding along: through the surface it stirs up waves, under water it leaves bubbles.
  stir(x0, y0, x1, y1) {
    const level = this.water.heightAt(x1);
    const crossed = (y0 - level) * (y1 - level) < 0;
    if (crossed || Math.abs(y1 - level) < 0.4) {
      this.water.disturb(x1, 0.55, clamp((y1 - y0) * 9 + (x1 - x0) * 2, -6, 6) || -1.5);
      if (crossed) this.splash(null, x1, 6, y1 < y0, true);
    } else if (y1 < level && Math.random() < 0.35) {
      this.bubbles.spawn(x1, y1, 0.3, 0.05 + Math.random() * 0.07, 1.2, 0.06);
    }
  }

  // ---------------------------------------------------------------- frame

  applyTier(tier) {
    this.scenery.plankton.setFraction(tier.plankton);
    this.caustics.setSize(tier.caustics);
  }

  update(t, dt, camera) {
    this.layout();
    this.caustics.render(this.core.renderer, t);
    this.dolphin.think(t, dt, this.inner, this.physics.floorAt);
    this.updateWash(dt);
    this.physics.step(dt);
    for (const toy of this.toys) toy.sync(dt);
    this.dolphin.render(t, dt, camera);
    this.waterMesh.update();
    this.scenery.update(t, camera);

    // a few bubbles from the sand now and then
    this.bubbleT -= dt;
    if (this.bubbleT <= 0) {
      this.bubbleT = 0.5 + Math.random() * 1.4;
      const x = this.view.xMin + Math.random() * (this.view.xMax - this.view.xMin);
      this.bubbles.spawn(x, this.floorAt(x) + 0.05, -1 + Math.random() * 1.5, 0.04 + Math.random() * 0.07, 1.0 + Math.random() * 0.5, 0.06);
    }
    this.fx.update();
    this.bubbles.update();
    const bh = this.core.renderer.getDrawingBufferSize(_v).y;
    this.scenery.plankton.update(camera, bh, this.core.renderer.getPixelRatio());
  }

  // ---------------------------------------------------------------- for the tests

  // Everything that plays, with where it is on the screen.
  screenInfo(camera, width, height) {
    return this.actors().map((item) => {
      const b = item.body;
      _p.set(b.x, b.y, 0).project(camera);
      return {
        id: item.id,
        type: item.type,
        x: (_p.x * 0.5 + 0.5) * width,
        y: (-_p.y * 0.5 + 0.5) * height,
        wx: b.x,
        wy: b.y,
        vx: b.vx,
        vy: b.vy,
        angle: b.a,
        radius: b.radius,
        held: !!b.held,
        sub: b.sub,
        washed: b.washed,
        visible: Math.abs(_p.x) < 1 && Math.abs(_p.y) < 1,
      };
    });
  }

  // The dolphins, in the form the other worlds report their fish.
  fishInfo(camera, width, height) {
    return this.screenInfo(camera, width, height)
      .filter((i) => i.type === 'dolphin')
      .map((i) => ({ id: i.id, kind: this.dolphin.fish.dna.kind, shape: 4, state: this.dolphin.mode, x: i.x, y: i.y, z: 0, visible: i.visible }));
  }
}
