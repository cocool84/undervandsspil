// A dolphin of the bay: the same animal as in the open sea (a Fish with shape 4 — its own
// eyes, smile and painting), but moved by the bay's physics. In the water it swims about by
// pushing itself along (never teleported) and now and then leaps on its own; held by a finger
// it wiggles happily; thrown into the air it turns a somersault timed to its flight, so it
// dives back in nose first — with a happy splash. When a ball comes down nearby it sprints
// over to bump it up again with its nose (the bay tells it where: `chase`). And it can leap
// to a point in the air — through a ring, or up to a little fish in a child's hand, which it
// takes and carries off for a moment (see show.js). There are up to three of them, each in a
// lane of its own; they glide through each other.

import * as THREE from 'three';
import { Fish, wrapAngle } from '../fish/fish.js';
import { clamp, damp } from '../util/math.js';
import { Body } from './physics.js';
import { TUNE } from './tuning.js';

const _look = new THREE.Vector3();
const TAU = Math.PI * 2;
const NOSE_UP = 0.95; // how high the body still is when the nose, pointing down, reaches the water

export class Dolphin {
  constructor(dna, lane = 0) {
    this.fish = new Fish(dna);
    this.lane = lane; // which of the dolphins it is: its own depth, a hair apart on the screen
    this.z = [0, -0.5, 0.42, -0.25, 0.2][lane % 5];
    const s = this.fish.size;
    // head, chest, belly, tail — along the body (the model swims along +x, nose at +1.35)
    this.body = new Body({
      type: 'dolphin',
      circles: [
        { x: 0.92 * s, y: -0.04 * s, r: 0.27 * s, m: 0.9 },
        { x: 0.3 * s, y: 0, r: 0.38 * s, m: 1.6 },
        { x: -0.4 * s, y: 0.01 * s, r: 0.33 * s, m: 1.2 },
        { x: -1.1 * s, y: 0.03 * s, r: 0.2 * s, m: 0.4 },
      ],
      mass: TUNE.dolphinMass,
      density: TUNE.dolphinDensity,
      bounce: 0.3,
      airDrag: 0.006,
      waterDrag: 0.55,
      spinDrag: 0.4,
    });
    this.body.dolphin = this;
    this.body.group = 1; // swimmers glide through each other
    this.mode = 'swim'; // 'swim' | 'leap' | 'air' | 'held' | 'show' (the run-up to a leap to a point)
    this.modeT = 0;
    this.dir = Math.random() < 0.5 ? 1 : -1;
    this.goalX = 0;
    this.depth = -1.8 - (lane % 3) * 0.7;
    this.nextTurn = 2 + lane;
    this.nextLeap = 7 + Math.random() * 5 + lane * 5;
    this.lanes = 1; // how many dolphins there are (with company each keeps to a depth of its own)
    this.chase = null; // { x, y }: get the nose there, fast (a ball is coming down)
    this.leaving = 0; // on its way out of the picture for good: −1 | 1
    this.jump = null; // a leap to a point: { point(), dir, maxY, kind, phase, t }
    this.carry = null; // the little fish in its mouth
    this.zNow = this.z;
    this.curiousFor = 0;
    this.point = new THREE.Vector3();
    this.roll = 0;
    this.flips = 0; // somersaults in the flight it is on
    this.turnLeft = 0;
    this.turned = 0; // how far it has turned in the air so far
    this.ceiling = 5; // the top cushion (set in think)
    this.thrown = false;
    this.swim = 0.6;
    this.coast = 0; // just thrown or hopping: let it fly, do not swim against it
    this.leapVx = TUNE.leapAcross; // how far a leap carries it sideways
    this.ownLeaps = true; // leaps on its own now and then (the tests switch this off)
    this.turn = 0; // turning round: how far it still has to swing (shown, not simulated)
    this.onTrick = null; // (dolphin, flips) => void — landed after a somersault
    this.onLeap = null; // (dolphin) => void — off on a leap of its own
    this.tricks = 0;
  }

  get mesh() {
    return this.fish.mesh;
  }

  get id() {
    return this.fish.dna.id;
  }

  get type() {
    return 'dolphin';
  }

  // (it swims under water by itself: there it never wins over a world bubble, see play.js)
  get swims() {
    return true;
  }

  setMode(mode) {
    this.mode = mode;
    this.modeT = 0;
  }

  // Is it free to be sent off on something (a ball, a ring, a fish)?
  get free() {
    return this.mode === 'swim' && !this.body.held && this.body.sub > 0.5 && !this.leaving && !this.jump && !this.carry;
  }

  // Leap to a point in the air, so that the top of the leap is right there: `point()` says
  // where it is now (a ring's middle, a fish in a hand), `dir` which way the leap goes,
  // `maxY` how high at most. First it swims down and back for a run-up.
  startJump({ point, dir, maxY, kind }) {
    if (!this.free) return false;
    this.jump = { point, dir, maxY, kind, phase: 'approach', t: 0 };
    this.setMode('show');
    this.chase = null;
    this.curiousFor = 0;
    return true;
  }

  // Never mind (still in the water: it swims on; in the air it simply lands).
  endJump() {
    this.jump = null;
    this.body.through = false;
    if (this.mode === 'show') this.setMode('swim');
  }

  // The leap as it should go, from the surface up to the point: where it leaves the water,
  // how fast, and where the run-up starts (straight along the leap, from down below).
  plan(J, bounds, floorAt) {
    const g = TUNE.gravity;
    const P = J.point();
    const vy0 = Math.sqrt(2 * g * (clamp(P.y, 0.9, J.maxY) + 0.1));
    const T = vy0 / g;
    // (with little room behind it for the run-up — near an edge — the leap is steeper)
    const room = (J.dir > 0 ? P.x - bounds.xMin : bounds.xMax - P.x) - 1.7;
    const across = clamp(Math.min(TUNE.jumpAcross * T, room), 1.2, 3.4);
    const vx0 = (J.dir * across) / T;
    const x0 = P.x - J.dir * across;
    const v = Math.hypot(vx0, vy0);
    const deep = Math.max(-0.1 - (floorAt(x0) + 1.0), 0.8);
    const L = Math.min(2.8, (deep * v) / vy0);
    return { vx0, vy0, sx: clamp(x0 - (vx0 / v) * L, bounds.xMin + 0.8, bounds.xMax - 0.8), sy: -0.1 - (vy0 / v) * L };
  }

  // Clear of the water at the end of the run-up: from exactly where it is now it gets the
  // speed that carries it in a clean arc to the point (as a hop or a bump sets a speed), so
  // the leap is the same on a fast and on a slow frame.
  launch() {
    const J = this.jump;
    const b = this.body;
    const P = J.point();
    const vy = Math.sqrt(2 * TUNE.gravity * Math.max(clamp(P.y, 0.9, J.maxY) - b.y, 0.3));
    b.vy = vy;
    b.vx = clamp((P.x - b.x) / (vy / TUNE.gravity), -9, 9);
    this.thrown = false; // (a clean leap, no somersault: it has a ring to get through)
    this.coast = 0;
    J.phase = 'flight';
    J.t = 0;
    this.takeOff();
    if (this.mode !== 'air') this.setMode('air');
    this.fish.happy.target = 1;
  }

  // In the air on its way to the point: a little steering, so it really gets there.
  guide() {
    const J = this.jump;
    if (!J || J.phase !== 'flight') return;
    const b = this.body;
    const P = J.point();
    const py = clamp(P.y, 0.9, J.maxY);
    if ((P.x - b.x) * J.dir < 0.45 || b.vy <= 0.5 || py - b.y < 0.05) return; // nearly there, or past it
    const vy = Math.sqrt(2 * TUNE.gravity * (py - b.y));
    const vx = clamp((P.x - b.x) / (vy / TUNE.gravity), -9, 9);
    b.ax = clamp((vx - b.vx) * 8, -14, 14);
    b.ay = clamp((vy - b.vy) * 8, -14, 14);
  }

  // The run-up under water: down and back to where it starts, then straight along the leap.
  runUp(t, dt, bounds, floorAt) {
    const b = this.body;
    const J = this.jump;
    const plan = this.plan(J, bounds, floorAt);
    J.t += dt;
    let vx;
    let vy;
    const run = J.phase === 'run';
    if (run) {
      vx = plan.vx0;
      vy = plan.vy0;
      this.dir = J.dir;
      if (J.t > 1.8) {
        this.endJump(); // (something is in the way: never mind)
        return;
      }
    } else {
      const dx = plan.sx - b.x;
      const dy = Math.max(plan.sy, floorAt(b.x) + 0.9) - b.y;
      const far = Math.hypot(dx, dy);
      const speed = Math.min(TUNE.jumpSprint, far * 5 + 1);
      vx = (dx / (far + 1e-4)) * speed;
      vy = (dy / (far + 1e-4)) * speed;
      if (Math.abs(dx) > 0.5) this.dir = dx > 0 ? 1 : -1;
      if (far < 0.7 || J.t > 3.5) {
        J.phase = 'run';
        J.t = 0;
        this.dir = J.dir;
        // nose first: if it came here the other way, it turns round now (the body is
        // mirrored and the swing only shown, as in every turn)
        if (Math.cos(b.a) * this.dir < 0) {
          b.a = wrapAngle(Math.PI - b.a);
          b.w = -b.w;
          this.turn = this.dir < 0 ? Math.PI : -Math.PI;
          this.roll = this.dir < 0 ? Math.PI : 0;
        }
      }
    }
    b.ax = (vx - b.vx) * TUNE.jumpPush * b.sub;
    b.ay = (vy - b.vy) * TUNE.jumpPush * b.sub + TUNE.gravity * (1 - 1 / b.density) * b.sub;
    const going = Math.hypot(b.vx, b.vy);
    let want;
    if (run) {
      want = going > 0.5 ? Math.atan2(b.vy, b.vx) : b.a;
    } else {
      if (Math.cos(b.a) * this.dir < 0 && Math.abs(Math.sin(b.a)) < 0.8 && Math.abs(this.turn) < 0.3) {
        b.a = wrapAngle(Math.PI - b.a);
        b.w = -b.w;
        this.turn = this.dir < 0 ? Math.PI : -Math.PI;
        this.roll = this.dir < 0 ? Math.PI : 0;
      }
      const pitch = clamp(Math.atan2(b.vy, Math.max(Math.abs(b.vx), 1.4)), -1.0, 1.0);
      want = this.dir > 0 ? pitch : Math.PI - pitch;
    }
    // (on the run-up it swings its nose up along the leap quickly)
    b.alpha = (wrapAngle(want - b.a) * (run ? 70 : 26) - b.w * (run ? 15 : 9)) * b.sub;
    this.swim = clamp(going / 2.6, 0.35, 2);
  }

  // A tap: a happy hop out of the water with a somersault.
  hop() {
    const b = this.body;
    if (b.held) return;
    if (this.jump) this.endJump(); // (a finger always wins: the show waits)
    if (b.sub > 0.3) {
      // from under water: swim straight up and out, however deep it is (see think)
      this.setMode('leap');
      this.modeT = 0.35;
      this.leapVx = 2.2;
    } else {
      b.vy = Math.max(b.vy, 0) + TUNE.hopUp;
      this.coast = 0.7;
    }
    this.thrown = true;
    this.fish.eyePop.kick(3);
    this.fish.flash = 0.7;
    this.fish.giggleT = 0.8;
    this.fish.happy.target = 1;
  }

  // Something interesting over there (a tap in the water): swim over and have a look.
  curious(x, y) {
    if (this.jump) return;
    this.point.set(x, y, 0);
    this.curiousFor = 3.5;
  }

  // Where its nose is: the head's circle, and how far ahead of the body's middle it lies.
  nose() {
    this.body.place();
    return this.body.circles[0];
  }

  noseX() {
    return this.nose().wx;
  }

  // It has just bumped the ball up: a happy little nod.
  bumped() {
    const f = this.fish;
    f.eyePop.kick(2.5);
    f.happy.target = 1;
    f.flash = 0.5;
    f.giggleT = 0.5;
    this.body.vy = Math.min(this.body.vy, 1.5);
  }

  // Time to go (a newer dolphin has come): swim out to the nearer side.
  leave(mid) {
    this.leaving = this.body.x >= mid ? 1 : -1;
    this.body.washed = this.leaving; // (the cushion on that side lets it through)
    this.chase = null;
    this.endJump();
    this.fish.happy.target = 1;
  }

  // Let go by a finger: if it flies, it flies with a trick.
  released() {
    this.thrown = true;
    this.coast = 0.7;
  }

  // How long until it comes down to the height `to`, and how fast it falls then. The pillow
  // at the top of the picture cuts a high flight short: from there it simply drops.
  flight(to) {
    const b = this.body;
    const top = this.ceiling - 0.5;
    const g = TUNE.gravity;
    if (b.vy > 0 && b.y < top && b.y + (b.vy * b.vy) / (2 * g) > top) {
      const rise = (b.vy - Math.sqrt(Math.max(b.vy * b.vy - 2 * g * (top - b.y), 0))) / g;
      const fall = Math.sqrt((2 * Math.max(top - to, 0)) / g);
      return { T: rise + fall + 0.06, vy: -g * fall };
    }
    const T = (b.vy + Math.sqrt(Math.max(b.vy * b.vy + 2 * g * Math.max(b.y - to, 0), 0))) / g;
    return { T, vy: b.vy - g * T };
  }

  // Leaving the water (or the finger) upwards: plan the flight. It lands nose first — after a
  // whole somersault (or two) if it was thrown high enough.
  takeOff() {
    const b = this.body;
    const { T, vy } = this.flight(NOSE_UP);
    if (!(T > 0.25)) return;
    const landing = Math.atan2(vy, Math.abs(b.vx) > 0.3 ? b.vx : this.dir * 0.3);
    this.flips = this.thrown && T > 0.62 ? (T > 1.45 ? 2 : 1) : 0;
    // how far it still has to turn before it lands (see fly): round to the landing angle, and
    // for a somersault at least one whole turn more, the way it is turning already
    const base = wrapAngle(landing - b.a);
    const way = Math.abs(base) > 0.25 ? Math.sign(base) : b.w < -1 || (Math.abs(b.w) <= 1 && this.dir > 0) ? -1 : 1;
    this.turnLeft = base + TAU * this.flips * way;
    this.turned = 0;
    b.w = clamp(this.turnLeft / T, -20, 20);
    this.setMode('air');
    this.fish.happy.target = 1;
    if (this.flips) {
      this.fish.eyePop.kick(3);
      this.fish.giggleT = Math.min(T, 1.2);
    }
  }

  // In the air: keep turning so that the nose points down the way it falls just as it reaches
  // the water — also when the flight turns out shorter or longer than planned (a bump against
  // the ball). If there is no time left for a whole turn, it leaves that turn out.
  fly(dt) {
    const b = this.body;
    this.turnLeft -= b.w * dt;
    this.turned += Math.abs(b.w) * dt;
    const vx = Math.abs(b.vx) > 0.3 ? b.vx : this.dir * 0.3;
    if (b.y <= NOSE_UP && b.vy < 0) {
      // nearly there: just keep the nose pointing the way it falls
      this.turnLeft = wrapAngle(Math.atan2(b.vy, vx) - b.a);
      b.alpha = clamp(this.turnLeft * 90 - b.w * 16, -260, 260);
      return;
    }
    const { T, vy } = this.flight(NOSE_UP);
    const time = Math.max(T, 0.08);
    const base = wrapAngle(Math.atan2(vy, vx) - b.a);
    let left = base + TAU * Math.round((this.turnLeft - base) / TAU);
    while (Math.abs(left) > Math.PI * 1.4 && Math.abs(left) / time > 23) left -= Math.sign(left) * TAU;
    this.turnLeft = left;
    b.alpha = clamp((left / time - b.w) * 16, -280, 280);
  }

  // ---------------------------------------------------------------- its own will

  think(t, dt, bounds, floorAt) {
    const b = this.body;
    const f = this.fish;
    this.modeT += dt;
    this.curiousFor -= dt;
    this.coast -= dt;
    this.ceiling = bounds.yMax;
    b.ax = 0;
    b.ay = 0;
    b.alpha = 0;

    // On the last stretch of a leap to a point — the run-up and the flight — it goes straight
    // through the toys in its way: a ball knocked up into the ring would spoil the leap.
    b.through = !!this.jump && this.jump.phase !== 'approach' && !b.held;
    if (b.held) {
      this.jump = null;
      if (this.mode !== 'held') {
        this.setMode('held');
        f.happy.target = 0.9;
        f.eyePop.kick(2);
      }
      this.swim = 1.5;
      return;
    }
    if (this.mode === 'held') {
      this.setMode(b.sub > 0.5 ? 'swim' : 'air');
      if (this.mode === 'air') this.takeOff();
    }

    const inWater = b.sub > 0.45;
    if (this.mode === 'air') {
      this.swim = 0.5;
      if (!inWater) {
        this.fly(dt);
        this.guide();
      }
      if ((inWater && this.modeT > 0.12) || this.modeT > 4) this.jump = null;
      if (inWater && this.modeT > 0.12) {
        // back in the water
        if (this.turned > 5.5) {
          // a whole turn in the air: a trick!
          this.tricks++;
          this.onTrick?.(this, Math.max(1, Math.round(this.turned / TAU)));
        }
        this.flips = 0;
        this.thrown = false;
        this.setMode('swim');
        this.nextLeap = 8 + Math.random() * 7;
        this.dir = b.vx >= 0 ? 1 : -1;
      } else if (this.modeT > 4) {
        this.setMode('swim'); // (come to rest on top of something)
      }
      return;
    }
    if (this.mode === 'show' && !this.jump) this.setMode('swim');
    if (this.mode === 'show') {
      // the run-up to a leap to a point: clear of the water, off it goes
      if (this.jump.phase === 'run' && b.sub < 0.15) this.launch();
      else if (b.sub < 0.2) this.swim = 0.5;
      else this.runUp(t, dt, bounds, floorAt);
      return;
    }
    if (!inWater && b.sub < 0.12 && b.vy > 2.5) {
      this.takeOff();
      if (this.mode === 'air') return;
    }
    if (b.sub < 0.2) {
      // lying on top of something or in the air without speed: nothing to push against
      this.swim = 0.5;
      return;
    }

    // where to: back and forth under the surface, with a look at whatever was tapped
    const mid = (bounds.xMin + bounds.xMax) / 2;
    const half = (bounds.xMax - bounds.xMin) / 2;
    this.nextTurn -= dt;
    const sprint = !!this.chase && !this.leaving;
    if (this.leaving) this.dir = this.leaving;
    else if (!sprint && (this.nextTurn <= 0 || Math.abs(b.x - mid) > half - 2.2)) {
      if (Math.abs(b.x - mid) > half - 2.2) this.dir = b.x > mid ? -1 : 1;
      else if (Math.random() < 0.35) this.dir = -this.dir;
      this.nextTurn = 3 + Math.random() * 4;
      const deep = Math.max(Math.min(-floorAt(b.x) - 2.6, 3.2), 0.4);
      // (alone it roams the whole depth; with company each keeps to a band of its own, so
      // they do not swim about as one clump)
      if (this.lanes > 1) this.depth = -1.1 - ((this.lane % this.lanes) + Math.random() * 0.7) * (deep / this.lanes);
      else this.depth = -1.1 - Math.random() * deep;
    }
    let tx = b.x + this.dir * 4;
    let ty = this.depth + Math.sin(t * 0.9 + 1.3 + this.lane * 2) * 0.35;
    let speed = TUNE.dolphinCruise;
    if (this.leaving) {
      tx = b.x + this.dir * 6;
      speed = 5.5;
    } else if (sprint) {
      // get the nose under the ball: the body's middle lies a little behind it
      const ahead = this.noseX() - b.x;
      if (Math.abs(this.chase.x - this.noseX()) > 0.6) this.dir = this.chase.x > this.noseX() ? 1 : -1;
      tx = this.chase.x - (Math.sign(ahead) === this.dir ? ahead : this.dir * Math.abs(ahead));
      ty = this.chase.y;
      speed = Math.min(TUNE.bumpSprint, Math.hypot(tx - b.x, ty - b.y) * 6 + 1.2);
    } else if (this.curiousFor > 0) {
      tx = this.point.x;
      ty = Math.min(this.point.y, -0.7);
      const far = Math.hypot(tx - b.x, ty - b.y);
      speed = Math.min(4.2, far * 2.2);
      if (far > 0.8) this.dir = tx > b.x ? 1 : -1;
    }
    ty = Math.max(ty, floorAt(b.x) + 1.0);

    // a leap of its own now and then: a run-up from below, then up and out
    this.nextLeap -= dt;
    if (this.ownLeaps && !sprint && !this.leaving && this.mode === 'swim' && this.nextLeap <= 0 && this.curiousFor <= 0 && Math.abs(b.x - mid) < half - 3.5) {
      this.setMode('leap');
      this.leapVx = TUNE.leapAcross;
      this.onLeap?.(this);
    }
    let vx;
    let vy;
    if (this.mode === 'leap') {
      vx = this.dir * this.leapVx;
      vy = this.modeT < 0.35 ? -3 : TUNE.leapUp;
      if (this.modeT > 1.5) {
        this.setMode('swim');
        this.nextLeap = 9 + Math.random() * 7;
      }
    } else {
      const dx = tx - b.x;
      const dy = ty - b.y;
      const d = Math.hypot(dx, dy) + 1e-4;
      vx = (dx / d) * speed;
      vy = (dy / d) * speed;
    }
    // swim: push towards the speed it wants, and turn the nose the way it goes
    const push = this.mode === 'leap' ? 9 : this.coast > 0 ? 0 : sprint ? TUNE.bumpPush : this.leaving ? 5 : TUNE.dolphinPush;
    b.ax = (vx - b.vx) * push * b.sub;
    b.ay = (vy - b.vy) * push * b.sub + TUNE.gravity * (1 - 1 / b.density) * b.sub; // (it holds its own depth)
    const going = Math.hypot(b.vx, b.vy);
    let want;
    if (this.mode === 'leap' || this.coast > 0) {
      want = going > 0.5 ? Math.atan2(b.vy, b.vx) : b.a;
    } else {
      // Swimming: the nose points where it is heading, never straight up or down. To go the
      // other way it turns round towards the child, as the fish do: the body is simply
      // mirrored, and the swing is only shown (see render).
      if (Math.cos(b.a) * this.dir < 0 && Math.abs(Math.sin(b.a)) < 0.8 && Math.abs(this.turn) < 0.3) {
        b.a = wrapAngle(Math.PI - b.a);
        b.w = -b.w;
        this.turn = this.dir < 0 ? Math.PI : -Math.PI;
        this.roll = this.dir < 0 ? Math.PI : 0;
      }
      const pitch = clamp(Math.atan2(b.vy, Math.max(Math.abs(b.vx), 1.4)), -1.0, 1.0);
      want = this.dir > 0 ? pitch : Math.PI - pitch;
    }
    b.alpha = (wrapAngle(want - b.a) * 26 - b.w * 9) * b.sub;
    this.swim = clamp(going / 2.6, 0.35, 2);
  }

  // ---------------------------------------------------------------- drawing

  render(t, dt, camera) {
    const b = this.body;
    const f = this.fish;
    // keep the belly down: when it points the other way it rolls over, like a real dolphin
    const upside = Math.cos(b.a) < 0;
    this.roll = damp(this.roll, upside ? Math.PI : 0, this.mode === 'air' ? 3 : 7, dt);
    this.turn = damp(this.turn, 0, 5.5, dt);
    if (Math.abs(this.turn) < 0.01) this.turn = 0;
    // a little turned towards the child, so the face shows
    const yaw = this.turn - 0.24 * Math.cos(b.a) * (1 - Math.abs(Math.sin(b.a)) * 0.6);
    if (this.curiousFor > 0 && this.mode === 'swim') _look.copy(this.point).setZ(2);
    else _look.copy(camera.position);
    f.vel.set(b.vx, b.vy, 0);
    f.display(t, dt, camera, { yaw, pitch: b.a, roll: this.roll, look: _look, swim: this.swim });
    // (for a leap through a ring it comes to the middle lane, where the ring's hole is)
    this.zNow = damp(this.zNow, this.jump ? 0 : this.z, 4, dt);
    f.pos.set(b.modelX(), b.modelY(), this.zNow);
    if (this.carry) {
      // the little fish it has taken: carried along gently on the tip of its nose, the two
      // of them nose to tail (not in its jaws: nobody is being eaten)
      const c = this.carry.body;
      const reach = 1.38 * f.size + this.carry.fish.radius * 0.9;
      c.x = b.modelX() + Math.cos(b.a) * reach;
      c.y = b.modelY() + Math.sin(b.a) * reach + 0.05;
      c.a = b.a;
      c.vx = b.vx;
      c.vy = b.vy;
      c.w = 0;
      this.carry.z = this.zNow + 0.15;
    }
    if (this.mode === 'swim' && this.curiousFor <= 0) f.happy.target = Math.max(f.happy.target, 0.25);
  }

  screenInfo(camera, width, height, out = new THREE.Vector3()) {
    out.set(this.body.x, this.body.y, 0).project(camera);
    return { x: (out.x * 0.5 + 0.5) * width, y: (-out.y * 0.5 + 0.5) * height };
  }

  dispose() {
    this.fish.dispose();
  }
}
