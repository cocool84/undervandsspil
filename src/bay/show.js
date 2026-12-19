// The director of the dolphin bay's little shows: who leaps when.
//
// Rings: a ring that a child has hung in the air is leapt through by the nearest free
// dolphin — confetti, a run on the harp, a happy whistle — and then sinks down again. Several
// rings are taken one after the other from left to right (with several dolphins they take
// turns: the next sets off when the one before is in the air), and after the last one comes
// the big cheer.
//
// Fish: a little fish held up over the water by a finger — a dolphin leaps up, takes it out
// of the hand (the one time a finger does not win: that is the game), dives with it and lets
// it go again under water. Nobody is ever eaten.
//
// A finger always wins otherwise: a ring or a dolphin that is grabbed belongs to the child.
// Everything here stops when the bay's `auto` switch is off (the tests), and whoever leaves —
// a dolphin, a ring, the whole world — is forgotten at once (see forget and reset).

import * as THREE from 'three';
import { TUNE } from './tuning.js';

const _v = new THREE.Vector3();
const _p = { x: 0, y: 0 };

export class Show {
  constructor(bay) {
    this.bay = bay;
    this.jumpers = []; // { dolphin, ring, passed, side }
    this.streak = []; // the rings leapt through in the show that is running
    this.cheerIn = 0; // the big cheer comes a moment after the last leap
    this.feed = null; // { fish, dolphin, phase: 'leap' | 'carry', t }
    this.retryAt = 0;
  }

  get active() {
    return this.jumpers.length > 0 || !!this.feed || this.streak.length > 0;
  }

  // Everything stops right now: nobody is on their way anywhere, and a fish in a dolphin's
  // mouth is back in the water. (Leaving the bay, the tests' switch.)
  reset() {
    for (const j of this.jumpers) j.dolphin.endJump();
    this.jumpers = [];
    this.streak = [];
    this.cheerIn = 0;
    if (this.feed) this.feed.dolphin.endJump();
    this.feed = null;
    for (const d of this.bay.dolphins) if (d.carry) this.free(d, true);
    for (const f of this.bay.fishes) f.aboveT = 0;
  }

  // This dolphin is going away (a newer one has come, our own animals were deleted): it is
  // in no show any more, and it leaves its fish behind.
  forget(dolphin) {
    this.jumpers = this.jumpers.filter((j) => j.dolphin !== dolphin);
    if (this.feed && this.feed.dolphin === dolphin) this.feed = null;
    dolphin.endJump();
    if (dolphin.carry) this.free(dolphin, true);
  }

  // Which way a dolphin leaps to a point at x: from the side it is on — unless there is too
  // little room for a run-up there and more on the other side.
  way(dolphin, x) {
    const inner = this.bay.inner;
    const left = x - inner.xMin;
    const right = inner.xMax - x;
    const dir = dolphin.body.x <= x ? 1 : -1;
    if (dir > 0 && left < 4 && right > left) return -1;
    if (dir < 0 && right < 4 && left > right) return 1;
    return dir;
  }

  // The free dolphin nearest to x (or none).
  nearest(x) {
    let best = null;
    for (const d of this.bay.dolphins) {
      if (!d.free) continue;
      if (!best || Math.abs(d.body.x - x) < Math.abs(best.body.x - x)) best = d;
    }
    return best;
  }

  update(t, dt) {
    const bay = this.bay;
    if (!bay.auto) {
      if (this.active || bay.dolphins.some((d) => d.carry)) this.reset();
      return;
    }
    this.updateRings(t, dt);
    this.updateFeed(t, dt);
  }

  // ---------------------------------------------------------------- rings

  updateRings(t, dt) {
    const bay = this.bay;
    // rings that have been leapt through sink a moment later
    for (const r of bay.rings) {
      if (r.sinkAt && (t >= r.sinkAt || r.state !== 'aloft')) {
        if (t >= r.sinkAt) r.sink();
        r.sinkAt = 0;
      }
    }
    // whoever is on the way to a ring: through it? missed? not wanted any more?
    this.jumpers = this.jumpers.filter((j) => {
      const d = j.dolphin;
      const ring = j.ring;
      const b = d.body;
      if (!d.jump) {
        // landed, or stopped: if it never got through, that was a miss
        if (!j.passed && ring.state === 'aloft') this.miss(ring);
        return false;
      }
      if (ring.body.held || ring.state !== 'aloft') {
        // a child has taken the ring (or it has gone): never mind
        if (!j.passed) d.endJump();
        return !!d.jump;
      }
      if (!j.passed && d.jump.phase === 'flight') {
        const side = Math.sign(b.x - ring.cx) * d.jump.dir;
        if (j.side < 0 && side >= 0) {
          // it crosses the ring's plane right now: through the hole?
          if (Math.abs(b.y - ring.cy) < TUNE.ringRadius * 0.85) this.through(j);
          else this.miss(ring);
        }
        j.side = side;
      }
      return true;
    });

    // the next ring in turn (from the left) gets the nearest free dolphin — as soon as
    // nobody is on a run-up any more
    if (!this.jumpers.some((j) => j.dolphin.mode === 'show')) {
      const taken = new Set(this.jumpers.map((j) => j.ring));
      const next = bay.rings.filter((r) => r.state === 'aloft' && !r.sinkAt && !r.body.held && !taken.has(r) && r.stillT >= TUNE.ringWait && t >= (r.retryAt ?? 0)).sort((a, b) => a.cx - b.cx)[0];
      if (next) {
        const d = this.nearest(next.cx);
        if (d) {
          const dir = this.way(d, next.cx);
          if (d.startJump({ point: () => this.ringPoint(next), dir, maxY: TUNE.jumpMaxY, kind: 'ring' })) this.jumpers.push({ dolphin: d, ring: next, passed: false, side: -1 });
        }
      }
    }
    // a ring nobody can leap through does not hang there for ever
    for (const r of bay.rings) if (r.state === 'aloft' && r.aloftT > TUNE.ringPatience && !this.jumpers.some((j) => j.ring === r)) r.sink();

    // the show is over when no ring hangs any more and everybody has landed: the big cheer
    if (this.streak.length && !this.jumpers.length && !bay.rings.some((r) => r.state === 'aloft' && !r.body.held)) {
      this.cheerIn -= dt;
      if (this.cheerIn <= 0) this.cheer();
    }
  }

  ringPoint(ring) {
    _p.x = ring.cx;
    _p.y = ring.cy;
    return _p;
  }

  // Through the ring: confetti, the harp a step higher for each ring, a happy whistle.
  through(j) {
    const bay = this.bay;
    const ring = j.ring;
    const d = j.dolphin;
    j.passed = true;
    this.streak.push(ring);
    this.cheerIn = 0.9;
    bay.stats.ringJumps++;
    ring.boing(1.4);
    ring.passedAt = bay.t;
    ring.passedBy = d.id;
    ring.passedX = ring.cx;
    ring.passedY = ring.cy;
    bay.fx.confetti(_v.set(ring.cx, ring.cy, 0.7), 26);
    bay.fx.sparkles(_v.set(ring.cx, ring.cy, 0.7), 8, 1.2);
    d.fish.eyePop.kick(2.5);
    d.fish.giggleT = 0.6;
    d.fish.flash = 0.5;
    const n = this.streak.length;
    const audio = bay.app.audio;
    audio.play('harp', { from: 3 + n * 2, count: 6, step: 0.045, gain: 0.06 });
    audio.play('animalTune', { kind: 4, trick: 'jump', base: d.fish.voice, short: true }, 0.08);
    // and down it sinks again, a moment later
    ring.sinkAt = bay.t + 0.55;
  }

  miss(ring) {
    this.bay.stats.ringMisses++;
    ring.misses++;
    ring.retryAt = this.bay.t + 1.2;
    if (ring.misses >= 3) ring.sink();
  }

  // The big cheer after the last ring: a fanfare, hearts over every dolphin — and after a
  // real show (more than one ring) confetti from all the rings once more.
  cheer() {
    const bay = this.bay;
    const rings = this.streak;
    this.streak = [];
    bay.stats.shows++;
    bay.app.audio.play('fanfare', { gain: 0.07 });
    for (const d of bay.dolphins) {
      bay.fx.love(_v.set(d.body.x, d.body.y + 0.8, 0.6), 6); // (right by it, also under water)
      d.fish.happy.target = 1;
      d.fish.giggleT = 0.8;
    }
    // confetti once more from where every ring hung (they have sunk down by now)
    for (const r of rings) bay.fx.confetti(_v.set(r.passedX, r.passedY, 0.7), rings.length > 1 ? 22 : 16);
  }

  // ---------------------------------------------------------------- a fish from the hand

  updateFeed(t, dt) {
    const bay = this.bay;
    // how long has each fish been held up over the water?
    for (const f of bay.fishes) {
      const b = f.body;
      f.aboveT = b.held && !f.carried && b.y - bay.water.heightAt(b.x) > TUNE.feedClear ? f.aboveT + dt : 0;
    }
    const F = this.feed;
    if (!F) {
      if (t < this.retryAt) return;
      const fish = bay.fishes.find((f) => f.aboveT >= TUNE.feedWait);
      if (!fish) return;
      const d = this.nearest(fish.body.x);
      if (!d) return;
      const dir = this.way(d, fish.body.x);
      // (the nose is ahead of the dolphin's middle: it is the nose that must reach the fish)
      const ahead = 0.95 * d.fish.size;
      const point = () => {
        _p.x = fish.body.x - dir * ahead;
        _p.y = fish.body.y - 0.1;
        return _p;
      };
      if (d.startJump({ point, dir, maxY: TUNE.feedMaxY, kind: 'fish' })) this.feed = { fish, dolphin: d, phase: 'leap', t: 0 };
      return;
    }
    const d = F.dolphin;
    if (F.phase === 'leap') {
      const fish = F.fish;
      if (!d.jump) {
        // it has landed without the fish (the child pulled it away): try again in a moment
        this.feed = null;
        this.retryAt = t + 1.2;
        return;
      }
      if (!fish.body.held || !bay.fishes.includes(fish)) {
        // the child let go: no fish to take — it just finishes its leap
        if (d.jump.phase !== 'flight') d.endJump();
        this.feed = null;
        return;
      }
      const n = d.nose();
      if (d.mode === 'air' && Math.hypot(fish.body.x - n.wx, fish.body.y - n.wy) < n.r + fish.body.radius + 0.3) this.take(F);
      return;
    }
    // carrying it: down under water, and after a moment it lets the fish go — at once if a
    // finger takes the dolphin
    F.t += d.body.sub > 0.8 ? dt : 0;
    if (F.t >= TUNE.feedCarry || d.body.held || !d.carry) {
      if (d.carry) this.free(d);
      this.feed = null;
      this.retryAt = t + 0.8;
    }
  }

  // The dolphin takes the fish out of the hand.
  take(F) {
    const bay = this.bay;
    const { fish, dolphin } = F;
    bay.play.drop(fish); // (the finger lets go; it stays on the glass and just stirs the water)
    fish.carried = true;
    bay.physics.remove(fish.body); // (out of the physics while it is carried — never in mid-step: see Bay.update)
    dolphin.carry = fish;
    dolphin.fish.chompT = 0.32;
    dolphin.fish.eyePop.kick(2.5);
    fish.boing(1);
    fish.dir = dolphin.jump ? dolphin.jump.dir : dolphin.dir;
    F.phase = 'carry';
    F.t = 0;
    bay.stats.fishTaken++;
    bay.fx.love(_v.set(fish.body.x, fish.body.y + 0.5, 0.7), 3);
    bay.fx.sparkles(_v.set(fish.body.x, fish.body.y, 0.7), 8, 1.0);
    const audio = bay.app.audio;
    audio.play('plop', { note: 9, gain: 0.11 });
    audio.play('animalTune', { kind: 4, trick: 'jump', base: dolphin.fish.voice, short: true }, 0.06);
  }

  // The dolphin lets the fish go again (`quiet`: without the little celebration).
  free(dolphin, quiet = false) {
    const bay = this.bay;
    const fish = dolphin.carry;
    dolphin.carry = null;
    if (!fish) return;
    fish.carried = false;
    fish.z = fish.lane;
    const b = fish.body;
    // off it darts, ahead of the dolphin
    b.vx = dolphin.body.vx + dolphin.dir * 4;
    b.vy = 0.5;
    b.w = 0;
    b.held = null;
    fish.dir = dolphin.dir;
    if (bay.fishes.includes(fish)) bay.physics.add(b);
    bay.stats.fishFreed++;
    if (quiet) return;
    bay.fx.love(_v.set(b.x, b.y + 0.4, 0.7), 2);
    bay.fx.ring(_v.set(b.x, b.y, 0.6), '#d8fbff', 0.5);
    bay.bubbles.burst(b.x, b.y, 0.4, 16, 0.4, 0.06, 0.18);
    fish.boing(1);
    const audio = bay.app.audio;
    audio.play('bloop', { note: 10, gain: 0.1, short: true });
    audio.play('fishTune', { trick: 'jump', base: fish.fish.voice, short: true }, 0.1);
  }
}
