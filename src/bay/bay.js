// The dolphin bay — the third world. Seen from the side, the picture is cut along the water
// line: sky, sun and an island with a lighthouse above, clear water and a sandy floor below.
// Nothing is tapped here: everything is dragged and thrown. Dolphins, a beach ball, a rubber
// duck, a buoy and little fish are bodies in a small physics world (see physics.js) with real
// waves (see water.js); fingers pull them about (see play.js). The feed button drops a new toy
// from the sky — and when the bay is full, a big wave washes the oldest ones away. A tap on a
// cloud shakes a toy or a fish out of it, a gull flies by and drops one, and a ball that
// comes down near a dolphin is bumped up again with its nose: throw and catch. Three rings
// float about: hung up in the air by a gentle hand, a dolphin leaps through them (a little
// show), and a little fish held up over the water is taken out of the hand by a leaping
// dolphin (see rings.js and show.js).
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
import { Physics } from './physics.js';
import { TUNE } from './tuning.js';
import { Thing, TOY_TYPES, createThingMaterial } from './things.js';
import { Dolphin } from './dolphin.js';
import { Swimmer } from './swimmers.js';
import { Gull } from './gull.js';
import { Clouds } from './clouds.js';
import { Ring } from './rings.js';
import { Show } from './show.js';
import { BayPlay } from './play.js';
import { createScenery, SKY } from './scenery.js';

// (How many toys, how big the splashes and where the cushions begin are set in tuning.js.
// The cushions that send things back start well inside the picture, so nothing is dragged
// right out to the edge of the screen, where the iPad's own swipes take over; the sandy floor
// lies above the bottom zone.)

const _p = new THREE.Vector3();
const _v = new THREE.Vector3();
const _q = new THREE.Vector3();
const GULL_REACH = 78; // px: how near a finger must come to startle the gull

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

    this.stats = { splashes: 0, tricks: 0, hops: 0, hits: 0, dropped: 0, washes: 0, washed: 0, bumps: 0, cloudTaps: 0, gifts: 0, drizzles: 0, gullDrops: 0, gullTaps: 0, fishOut: 0, ringJumps: 0, ringMisses: 0, shows: 0, fishTaken: 0, fishFreed: 0 };
    this.toyMaterial = createThingMaterial(0.6);
    this.toys = [];
    this.rings = []; // (not toys: they are never washed away and do not count among them)
    this.dolphins = [];
    this.fishes = [];
    this.leavers = []; // swimmers on their way out of the picture (no finger can take them)
    this.dropIndex = 0;
    this.giftIndex = 0;
    this.washing = null;
    this.arrival = null; // a new dolphin from the factory is on its way: seconds to go
    this.rain = []; // drops from a cloud on their way down: { x, t }
    this.bubbleT = 1;
    this.t = 0;
    // Everything that happens by itself — the gull's flights, the dolphins' own leaps and
    // their bumping the ball — can be switched off (the tests do, to see only what they do).
    this.auto = true;
    this.clouds = new Clouds(this.scenery.clouds);
    this.gull = new Gull(createThingMaterial(0.08)); // (feathers, not shiny plastic: its dark eyes stay dark)
    scene.add(this.gull.group);
    this.play = new BayPlay(this);
    this.show = new Show(this);
    this.layout();

    // to begin with: the dolphins, a ball, a duck and a buoy
    const w = this.view.xMax - this.view.xMin;
    this.syncDolphins();
    this.addToy('ball', -w * 0.26, 0.4);
    this.addToy('duck', w * 0.1, 0.2);
    this.addToy('buoy', w * 0.3, -0.2);
    // …and the three rings, standing in the water between them
    [-0.38, -0.14, 0.2].forEach((at, i) => {
      const ring = new Ring(i, this.toyMaterial);
      ring.body.x = w * at;
      ring.body.y = -0.45;
      this.rings.push(ring);
      this.physics.add(ring.body);
      this.scene.add(ring.mesh);
    });
  }

  // ---------------------------------------------------------------- who is here

  // The dolphins that play here: the children's own from the open sea, the newest first —
  // and while there are fewer than the bay has room for, the sea's own dolphin as well.
  dolphinDNAs() {
    const own = (this.app.populations?.ocean?.own ?? []).filter((d) => d.shape === 4).sort((a, b) => a.born - b.born);
    const list = own.slice(-TUNE.maxDolphins).reverse();
    if (list.length < TUNE.maxDolphins) list.push(SEA_STARTERS[0]);
    return list;
  }

  // (the first of them, for everything that only needs one)
  get dolphin() {
    return this.dolphins[0];
  }

  // Asked again whenever the sea's own animals change. `live`: we are looking at the bay —
  // newcomers drop in from the sky with a splash, and whoever must go swims out to the side.
  syncDolphins({ live = false } = {}) {
    const want = this.dolphinDNAs();
    const ids = new Set(want.map((d) => d.id));
    for (const d of [...this.dolphins]) {
      if (ids.has(d.id)) continue;
      this.show.forget(d); // (it is in no show any more, and a fish in its mouth is free)
      this.dolphins.splice(this.dolphins.indexOf(d), 1);
      if (d.body.held) this.physics.release(d.body);
      if (live) {
        d.leave((this.inner.xMin + this.inner.xMax) / 2);
        this.leavers.push(d);
      } else {
        this.removeSwimmer(d);
      }
    }
    const w = this.view.xMax - this.view.xMin;
    for (const dna of want) {
      if (this.dolphins.some((d) => d.id === dna.id)) continue;
      const lanes = new Set(this.dolphins.map((d) => d.lane));
      const lane = [0, 1, 2, 3, 4].find((i) => !lanes.has(i));
      const d = new Dolphin(dna, lane);
      d.onTrick = (dolphin, flips) => {
        this.stats.tricks++;
        this.fx.love(_v.set(dolphin.body.x, dolphin.body.y + 0.4, 0.6), 4 + flips * 3);
        this.app.audio.play('animalTune', { kind: 4, trick: 'flip', base: dolphin.fish.voice }, 0.05);
      };
      const b = d.body;
      if (live) {
        // in from the sky, nose first
        b.x = this.inner.xMin + 2.5 + Math.random() * (this.inner.xMax - this.inner.xMin - 5);
        b.y = this.view.yMax + 1.6;
        b.vy = -2;
        b.a = -Math.PI / 2;
        b.entering = true;
        d.ceiling = this.inner.yMax;
        d.takeOff();
        this.fx.sparkles(_v.set(b.x, this.view.yMax - 0.6, 0.4), 12, 1.6, '#fff6c4');
        this.app.audio.play('harp', { from: 6, count: 6, step: 0.06, gain: 0.05 });
      } else {
        b.x = w * [-0.04, 0.2, -0.3, 0.34, -0.16][lane];
        b.y = -2 - (lane % 3) * 0.7;
      }
      this.dolphins.push(d);
      this.physics.add(b);
      this.scene.add(d.mesh);
    }
    this.dolphins.sort((a, b) => want.findIndex((d) => d.id === a.id) - want.findIndex((d) => d.id === b.id));
  }

  // A brand-new dolphin from the fish factory: it drops in as soon as the bubble curtain has
  // cleared (and if the bay is full, the one that has been here longest swims out).
  welcome() {
    this.arrival = 1.0;
  }

  removeSwimmer(s) {
    this.physics.remove(s.body);
    this.scene.remove(s.mesh);
    s.dispose();
  }

  // Coming (back) to the bay.
  enter() {
    this.play.releaseAll();
    this.show.reset();
    for (const s of this.leavers.splice(0)) this.removeSwimmer(s);
    this.arrival = null;
    this.syncDolphins();
    if (!this.gull.flying) this.gull.wait = TUNE.gullFirst;
  }

  // Switch everything that happens by itself on or off (see `auto`).
  setAuto(on) {
    this.auto = on;
    if (!on) this.show.reset();
    for (const d of this.dolphins) {
      d.ownLeaps = on;
      d.chase = null;
    }
  }

  // Everything a finger can take hold of.
  actors() {
    return [...this.toys, ...this.rings, ...this.dolphins, ...this.fishes.filter((f) => !f.carried)];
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

  // A little fish joins in at (x, y). When there are too many, the one that has been here
  // longest — and that no finger is holding — swims out to the side.
  addFish(x, y, { vx = 0, vy = -2, dna = undefined, swimmer = new Swimmer(dna) } = {}) {
    const b = swimmer.body;
    b.x = x;
    b.y = y;
    b.vx = vx;
    b.vy = vy;
    b.a = -Math.PI / 2 + (Math.random() - 0.5);
    b.w = (Math.random() - 0.5) * 6;
    b.entering = y + b.radius >= this.inner.yMax;
    this.fishes.push(swimmer);
    this.physics.add(b);
    if (!swimmer.mesh.parent) this.scene.add(swimmer.mesh);
    while (this.fishes.length > TUNE.maxFish) {
      const oldest = this.fishes.filter((f) => !f.body.held && !f.carried && f !== swimmer).sort((a, b2) => a.born - b2.born)[0];
      if (!oldest) break;
      this.fishes.splice(this.fishes.indexOf(oldest), 1);
      oldest.leave((this.inner.xMin + this.inner.xMax) / 2);
      this.leavers.push(oldest);
      this.stats.fishOut++;
      this.app.audio.play('goodbye', { gain: 0.05 });
    }
    return swimmer;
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
    this.floorY = v.yMin + TUNE.edgeBottom * h;
    const side = Math.max(TUNE.edgeSide * w, TUNE.edgeLeast);
    this.inner.xMin = v.xMin + side;
    this.inner.xMax = v.xMax - side;
    this.inner.yMax = v.yMax - Math.max(TUNE.edgeTop * h, TUNE.edgeLeast);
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
    if (this.toys.length < TUNE.maxToys) {
      this.drop();
      return true;
    }
    const victims = this.toys
      .filter((t) => !t.body.held)
      .sort((a, b) => a.born - b.born)
      .slice(0, TUNE.washCount);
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

  // The next toy in turn (ball, duck, buoy, …), not yet in the water.
  nextToy() {
    const types = TOY_TYPES;
    const thing = new Thing(types[this.dropIndex % types.length], this.toyMaterial, Math.floor(this.dropIndex / types.length) + 1);
    this.dropIndex++;
    thing.fresh = true; // on its way down from the sky: the dolphins leave it alone
    return thing;
  }

  // A toy comes down: from above the picture (the feed button), or from (x, y) — a cloud.
  drop(x = null, y = null) {
    const thing = this.nextToy();
    const b = thing.body;
    b.x = x ?? this.inner.xMin + 1.2 + Math.random() * (this.inner.xMax - this.inner.xMin - 2.4);
    b.y = y ?? this.view.yMax + 1.1;
    b.entering = b.y + b.radius >= this.inner.yMax; // coming in over the top cushion
    b.vy = -3;
    b.w = (Math.random() - 0.5) * 5;
    b.a = (Math.random() - 0.5) * 1.2;
    this.toys.push(thing);
    this.physics.add(b);
    this.scene.add(thing.mesh);
    thing.sync(0);
    this.stats.dropped++;
    this.fx.sparkles(_v.set(b.x, Math.min(b.y, this.view.yMax - 0.5), 0.4), 8, 1.4, '#fff6c4');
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
      if (this.toys.length < TUNE.maxToys) this.drop();
    }
  }

  // ---------------------------------------------------------------- clouds and the gull

  // What comes next out of a cloud or the gull's beak: a toy and a fish in turn while there
  // is room for toys, then fish only (the oldest fish makes room, see addFish). Nothing while
  // too many fish are still on their way out.
  nextGift(carried = 0) {
    const toyRoom = !this.washing && this.toys.length + carried < TUNE.maxToys;
    const fishRoom = this.leavers.length < 3;
    if (toyRoom && fishRoom) return this.giftIndex++ % 2 === 0 ? 'toy' : 'fish';
    return toyRoom ? 'toy' : fishRoom ? 'fish' : null;
  }

  // What a tap up in the sky would hit: 'gull' | 'cloud' | null (no side effects).
  sceneryAt(cx, cy) {
    const camera = this.core.camera;
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (this.gull.flying) {
      const g = this.gull.screenInfo(camera, w, h, _q);
      if (Math.hypot(cx - g.x, cy - g.y) < GULL_REACH) return { type: 'gull' };
    }
    const cloud = this.clouds.pick(cx, cy, camera, w, h);
    return cloud ? { type: 'cloud', cloud } : null;
  }

  // A tap on the gull or on a cloud (what sceneryAt found). Returns what was hit.
  tapScenery(hit) {
    if (hit.type === 'gull') this.tapGull();
    else this.tapCloud(hit.cloud);
    return hit.type;
  }

  // A cloud squashes and shakes something out: a toy, a little fish — or just a few drops.
  tapCloud(c) {
    const audio = this.app.audio;
    const again = this.t - this.clouds.tappedAt[c.i] < TUNE.cloudPause;
    this.clouds.squeeze(c.i, this.t);
    this.stats.cloudTaps++;
    audio.play('puff', { gain: 0.07, freq: 700, dur: 0.25 });
    // little white puffs fly off it
    const at = this.play.toWorld(c.x, c.y, _q);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      this.fx.spawn(SHAPE.DUST, at.x + Math.cos(a) * 0.9, at.y + Math.sin(a) * 0.45, 0.3, { vx: Math.cos(a) * 2.6, vy: Math.sin(a) * 1.6 + 0.6, drag: 2.4, life: 0.7, size: 0.5, color: '#ffffff' });
    }
    // the place on the play plane that lies under the cloud's belly on the screen — but never
    // outside the cushions, which would shoot the thing back in
    const p = this.play.toWorld(c.x, c.y + c.ry * 0.5, _q);
    const x = clamp(p.x, this.inner.xMin + 1.3, this.inner.xMax - 1.3);
    const y = Math.max(Math.min(p.y, this.inner.yMax - 1.2), 1.2);
    const gift = again ? null : this.nextGift();
    if (gift === 'toy') {
      this.drop(x, y);
      this.stats.gifts++;
    } else if (gift === 'fish') {
      this.addFish(x, y);
      this.stats.gifts++;
      this.fx.sparkles(_v.set(x, y, 0.4), 8, 1.2, '#d8fbff');
      audio.play('bloop', { note: 11, gain: 0.1, short: true });
      audio.play('sparkle', { from: 9, count: 4, gain: 0.035 }, 0.05);
    } else {
      // only rain: a few drops that make rings on the water
      this.stats.drizzles++;
      for (let i = 0; i < 6; i++) {
        const dx = (Math.random() - 0.5) * 1.6;
        const delay = Math.random() * 0.25;
        this.fx.spawn(SHAPE.DOT, x + dx, y, 0.4, { vy: -1.5, gravity: -TUNE.gravity * 0.9, drag: 0.2, life: 1.2, size: 0.16, color: '#eafcff', delay });
        this.rain.push({ x: x + dx, t: delay + Math.sqrt((2 * Math.max(y, 0.2)) / (TUNE.gravity * 0.9)) });
      }
      audio.play('sparkle', { from: 11, count: 5, gain: 0.035 });
    }
    return gift;
  }

  // The gull sets off across the sky with something in its beak (if there is room for it).
  launchGull(dir = undefined) {
    const g = this.gull;
    if (!g.launch(this.view, this.inner, dir)) return false;
    const gift = this.nextGift();
    if (gift === 'toy') g.cargo = { kind: 'toy', item: this.nextToy() };
    else if (gift === 'fish') g.cargo = { kind: 'fish', item: new Swimmer() };
    if (g.cargo) this.scene.add(g.cargo.item.mesh);
    if (this.app.audio.baySounds) this.app.audio.play('gull', { gain: 0.03, calls: 2 });
    return true;
  }

  tapGull() {
    const g = this.gull;
    g.startle();
    g.dropX = g.x; // let go right here (as soon as it is over the bay)
    this.stats.gullTaps++;
    this.fx.sparkles(_v.set(g.x, g.y, 0.2), 8, 1.2, '#fff6c4');
    if (this.app.audio.baySounds) this.app.audio.play('gull', {});
    else this.app.audio.play('blink', { note: 11, gain: 0.08 });
  }

  updateGull(dt) {
    const g = this.gull;
    if (!g.flying) {
      if (!this.auto) return;
      g.wait -= dt;
      if (g.wait <= 0) this.launchGull();
      return;
    }
    const gone = g.update(dt, this.view);
    const cargo = g.cargo;
    if (cargo) {
      const item = cargo.item;
      const at = g.cargoPoint(_q);
      const b = item.body;
      b.x = at.x;
      // (it hangs from the tip of the beak: a toy right under it, a fish by its tail, nose
      // down — drawn in the gull's own plane, so the two stay together on the screen)
      b.y = at.y - (cargo.kind === 'fish' ? TUNE.fishLength * 0.8 : b.radius * 1.02);
      if (cargo.kind === 'fish') item.z = -0.5;
      b.a = cargo.kind === 'fish' ? -Math.PI / 2 : Math.sin(g.t * 3) * 0.2;
      const over = g.x > this.inner.xMin + 1.2 && g.x < this.inner.xMax - 1.2;
      const room = cargo.kind === 'fish' ? this.leavers.length < 3 : !this.washing && this.toys.length < TUNE.maxToys;
      if (g.lettingGo && over && room) {
        // let go: it falls with the gull's own speed
        g.cargo = null;
        this.stats.gullDrops++;
        const vx = g.dir * TUNE.gullSpeed * 0.6;
        if (cargo.kind === 'fish') {
          item.z = item.lane;
          this.addFish(b.x, b.y, { vx, vy: 0, swimmer: item });
        } else {
          b.vx = vx;
          b.vy = 0;
          b.w = (Math.random() - 0.5) * 5;
          this.toys.push(item);
          this.physics.add(b);
          this.stats.dropped++;
        }
        this.app.audio.play('plop', { note: 10, gain: 0.09 });
      } else if (cargo.kind === 'fish') {
        item.swim = 1.8; // it wriggles in the beak
        item.render(this.t, dt, this.core.camera);
      } else {
        item.sync(dt);
      }
    }
    if (gone) {
      // off it flies — with whatever it could not let go of
      if (g.cargo) {
        this.scene.remove(g.cargo.item.mesh);
        g.cargo.item.dispose?.();
        g.cargo = null;
      }
      g.wait = TUNE.gullMin + Math.random() * (TUNE.gullMax - TUNE.gullMin);
    }
  }

  // ---------------------------------------------------------------- throw and catch

  // Where and when a ball in the air comes down to the water (its own little forecast: the
  // air slows a beach ball a lot).
  landing(b) {
    const r = b.circles[0].r;
    const dt = 1 / 60;
    let x = b.x;
    let y = b.y;
    let vx = b.vx;
    let vy = b.vy;
    for (let t = 0; t < 2.6; t += dt) {
      const speed = Math.hypot(vx, vy);
      vx -= b.airDrag * speed * vx * dt;
      vy -= (TUNE.gravity + b.airDrag * speed * vy) * dt;
      x = clamp(x + vx * dt, this.inner.xMin + r, this.inner.xMax - r);
      y += vy * dt;
      if (y + r > this.inner.yMax) {
        y = this.inner.yMax - r;
        vy = Math.min(vy, 0);
      }
      if (vy < 0 && y - r <= this.water.heightAt(x) + 0.05) return { x, t };
    }
    return null;
  }

  // A ball that comes down near a dolphin: the nearest free one sprints over and bumps it up
  // again with its nose — a few times in a row, until a child takes the ball again.
  updateCatch() {
    for (const d of this.dolphins) d.chase = null;
    for (const toy of this.toys) {
      if (toy.type !== 'ball') continue;
      const b = toy.body;
      const r = b.circles[0].r;
      const over = b.y - r - this.water.heightAt(b.x);
      if (b.sub > 0.03) {
        if (b.sub > 0.3) {
          toy.fresh = false;
          toy.peak = 0;
        }
        continue;
      }
      toy.peak = Math.max(toy.peak, over);
      if (!this.auto || b.held || b.washed || b.entering || toy.fresh || toy.rally >= TUNE.bumpMax || toy.peak < 0.8) continue;
      const hit = this.landing(b);
      if (!hit) continue;
      let best = null;
      let nearest = Infinity;
      for (const d of this.dolphins) {
        if (d.chase || d.body.held || d.mode !== 'swim' || d.body.sub < 0.5) continue;
        const far = Math.abs(hit.x - d.noseX());
        if (far > 0.7 + TUNE.bumpSprint * Math.max(hit.t - 0.12, 0)) continue; // it cannot make it
        if (far < nearest) {
          nearest = far;
          best = d;
        }
      }
      if (!best) continue;
      // under the ball, and up to the surface for the last moment
      best.chase = { x: hit.x, y: hit.t > 0.32 ? -0.95 : -0.2 };
      const n = best.nose();
      if (b.vy < 2 && over < 0.75 && Math.hypot(b.x - n.wx, b.y - n.wy) < r + n.r + 0.32) this.nudge(best, toy);
    }
  }

  // The bump itself: up goes the ball.
  nudge(dolphin, toy) {
    const b = toy.body;
    const mid = (this.inner.xMin + this.inner.xMax) / 2;
    b.vy = TUNE.bumpUp;
    // (a little towards the middle, so the game stays in the picture)
    b.vx = clamp((mid - b.x) * 0.3 + (Math.random() - 0.5) * 1.6, -3.5, 3.5);
    b.w += (Math.random() - 0.5) * 6;
    // the two do not also bump into each other the ordinary way: one push, one "boing"
    b.skip = dolphin.body;
    b.skipUntil = this.physics.t + 0.25;
    toy.rally++;
    toy.peak = 0;
    toy.boing(1);
    dolphin.bumped();
    this.stats.bumps++;
    this.fx.sparkles(_v.set(b.x, b.y - b.circles[0].r * 0.6, 0.6), 7, 1.0);
    if (toy.rally === 1) this.fx.love(_v.set(dolphin.body.x, dolphin.body.y + 0.6, 0.6), 2);
    const audio = this.app.audio;
    audio.play('boing', { gain: 0.11, base: 262 + 40 * toy.rally });
    audio.play('animalTune', { kind: 4, trick: 'jump', base: dolphin.fish.voice, short: true }, 0.05);
  }

  // ---------------------------------------------------------------- splashes, bumps and sounds

  splash(body, x, speed, entering, quiet = false) {
    const size = Math.min(body ? body.radius : 0.6, 1.3);
    const k = clamp(((speed * size) / 14) * TUNE.splashScale, 0, 1);
    const y = this.water.heightAt(x);
    if (k > 0.12 && !quiet) this.stats.splashes++;
    const n = Math.round(3 + 15 * k);
    for (let i = 0; i < n; i++) {
      this.fx.spawn(SHAPE.DOT, x + (Math.random() - 0.5) * size * 1.6, y + 0.05, 0.4 + Math.random() * 0.7, {
        vx: (Math.random() - 0.5) * (2.2 + 7 * k),
        vy: 2.4 + Math.random() * (3 + 8 * k),
        gravity: -TUNE.gravity * 0.9,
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
    if (k > TUNE.splashSound) audio.play('splash', { gain: 0.07 + 0.13 * k, bubbles: 1 + Math.round(3 * k) });
    else audio.play('bloop', { note: 6 + Math.round(k * 10), gain: 0.08 + 0.2 * k, short: true });
  }

  bump(a, b, speed) {
    const k = clamp(speed / 12, 0.15, 1);
    this.stats.hits++;
    a.thing?.boing(k);
    b.thing?.boing(k);
    a.swimmer?.boing(k);
    b.swimmer?.boing(k);
    a.ring?.boing(k);
    b.ring?.boing(k);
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
    if (item.type === 'ball') item.rally = 0; // a child has the ball again: the game starts anew
    if (item.type === 'ring') item.grabbed();
    if (item.type === 'dolphin') {
      item.fish.eyePop.kick(2.5);
      audio.play('animalTune', { kind: 4, trick: 'jump', base: item.fish.voice, short: true }, 0.04);
    }
  }

  // A short tap: the thing hops.
  onTap(item) {
    const audio = this.app.audio;
    const b = item.body;
    this.stats.hops++;
    if (item.type === 'dolphin') {
      item.hop();
      this.fx.love(_v.set(b.x, b.y, 0.6), 4);
      audio.play('animalTune', { kind: 4, trick: 'jump', base: item.fish.voice });
      return;
    }
    if (item.type === 'ring' && item.wasAloft) {
      // a tap on a ring that hangs in the air: it gives a little, and stays where it is
      item.hang();
      item.boing(1);
      this.fx.sparkles(_v.set(item.cx, item.cy, 0.6), 6, 1.0);
      audio.play('pling', { note: 8 + item.index, gain: 0.07, decay: 0.5 });
      return;
    }
    b.vy = Math.max(b.vy, 0) + (b.sub > 0.2 ? 9 : 6.5);
    b.w += (Math.random() - 0.5) * 7;
    item.boing(1);
    this.fx.sparkles(_v.set(b.x, b.y, 0.6), 6, 1.0);
    if (item.type === 'ball') {
      item.rally = 0;
      audio.play('boing', { gain: 0.11 });
    } else if (item.type === 'fish') audio.play('fishTune', { trick: 'jump', base: item.fish.voice, short: true });
    else if (item.type === 'ring') audio.play('pling', { note: 8 + item.index, gain: 0.07, decay: 0.5 });
    else if (item.type === 'duck') audio.play('blink', { note: 9, gain: 0.08 });
    else audio.play('bell', { note: 4, gain: 0.06 });
  }

  onThrow(item, speed) {
    if (item.type === 'dolphin') item.released();
    // A ring let go GENTLY up in the air stays hanging there (for a dolphin to leap
    // through). Thrown, it is a toy like any other: it flies, falls and splashes.
    if (item.type === 'ring' && speed < TUNE.ringCalm && item.clearOf(this.water) >= TUNE.ringClear) {
      item.hang();
      this.fx.sparkles(_v.set(item.cx, item.cy, 0.6), 8, 1.2, '#fff6c4');
      this.app.audio.play('pling', { note: 10 + item.index, gain: 0.07, decay: 0.7 });
    }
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
      // the nearest dolphin comes over for a look
      let near = null;
      for (const d of this.dolphins) if (!near || Math.abs(d.body.x - p.x) < Math.abs(near.body.x - p.x)) near = d;
      near?.curious(p.x, p.y);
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
    this.t = t;
    this.layout();
    this.caustics.render(this.core.renderer, t);

    // a new dolphin from the factory drops in once the bubble curtain has cleared
    if (this.arrival !== null && (this.arrival -= dt) <= 0) {
      this.arrival = null;
      this.syncDolphins({ live: true });
    }
    // only one dolphin leaps by itself at a time
    const busy = this.dolphins.find((d) => d.mode === 'leap' || d.mode === 'air' || d.mode === 'show');
    for (const d of this.dolphins) {
      d.ownLeaps = this.auto && (!busy || busy === d);
      d.lanes = this.dolphins.length;
    }
    this.updateCatch();
    // (the director may take a fish out of the physics or put it back: here, never in mid-step)
    this.show.update(t, dt);
    const floorAt = this.physics.floorAt;
    for (const d of this.dolphins) d.think(t, dt, this.inner, floorAt);
    for (const f of this.fishes) if (!f.carried) f.think(t, dt, this.inner, floorAt, this.fishes, this.dolphins);
    for (const r of this.rings) r.think(t, dt, this, this.auto);
    // whoever is leaving swims out; once out of the picture it is gone (never in mid-step:
    // the physics must not lose a body while it is working)
    this.leavers = this.leavers.filter((s) => {
      const b = s.body;
      s.leaveT = (s.leaveT ?? 0) + dt;
      if (b.x < this.view.xMin - b.radius - 0.6 || b.x > this.view.xMax + b.radius + 0.6 || s.leaveT > 9) {
        this.removeSwimmer(s);
        return false;
      }
      s.think(t, dt, this.inner, floorAt);
      return true;
    });
    this.updateWash(dt);
    this.updateGull(dt);
    this.physics.step(dt);
    for (const toy of this.toys) toy.sync(dt);
    for (const r of this.rings) r.sync(dt);
    for (const d of this.dolphins) d.render(t, dt, camera);
    for (const f of this.fishes) f.render(t, dt, camera);
    for (const s of this.leavers) s.render(t, dt, camera);
    this.clouds.update(dt);
    this.waterMesh.update();
    this.scenery.update(t, camera);

    // rain from a cloud reaches the water: little rings
    if (this.rain.length) {
      this.rain = this.rain.filter((d) => {
        if ((d.t -= dt) > 0) return true;
        this.water.disturb(d.x, 0.3, -1.4);
        return false;
      });
    }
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
      // (a ring is where its middle is, not where its heavy bottom is)
      const wx = item.cx ?? b.x;
      const wy = item.cy ?? b.y;
      _p.set(wx, wy, 0).project(camera);
      return {
        id: item.id,
        type: item.type,
        x: (_p.x * 0.5 + 0.5) * width,
        y: (-_p.y * 0.5 + 0.5) * height,
        wx,
        wy,
        vx: b.vx,
        vy: b.vy,
        angle: b.a,
        radius: b.radius,
        held: !!b.held,
        sub: b.sub,
        aloft: item.state === 'aloft',
        washed: b.washed,
        visible: Math.abs(_p.x) < 1 && Math.abs(_p.y) < 1,
      };
    });
  }

  // The dolphins and the little fish, in the form the other worlds report their fish.
  fishInfo(camera, width, height) {
    const info = new Map(this.screenInfo(camera, width, height).map((i) => [i.id, i]));
    return [...this.dolphins, ...this.fishes].map((s) => {
      const i = info.get(s.id);
      return { id: s.id, kind: s.fish.dna.kind, shape: s.fish.dna.shape, state: s.mode ?? 'swim', x: i.x, y: i.y, z: 0, visible: i.visible };
    });
  }

  // The clouds and the gull on the screen.
  skyInfo(camera, width, height) {
    return { clouds: this.clouds.screenInfo(camera, width, height), gull: this.gull.screenInfo(camera, width, height) };
  }
}
