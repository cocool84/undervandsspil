// The physics of the dolphin bay: rigid bodies made of circles, in the vertical play plane
// (x to the right, y up, the water's rest level at y = 0). Gravity everywhere; in the water
// buoyancy and drag against the water's own motion, so floating things bob with the waves.
// Whatever breaks the surface pushes the water (see water.js) and reports a splash. Fingers
// hold bodies with a stiff, damped spring; soft cushions well inside the edges of the picture
// send everything back. Plain numbers only (no three.js).

import { TUNE } from './tuning.js';

// (how it all feels — gravity, the grip, the cushions — is set in tuning.js)
const STEP = 1 / 120;
const MAX_SUBSTEPS = 6;

let nextId = 1;

export class Body {
  // circles: [{ x, y, r, m, b }] in model coordinates — m: share of the mass, b: share of the
  // buoyancy (both are normalised). density: how much of it floats under water (0.3: high on
  // the water … 1: hovering). A circle with `ghost` only floats: nothing bumps into it (the
  // hole in the middle of a ring, which still has to carry the ring on the water).
  constructor({ type = 'thing', circles, mass = 1, density = 0.5, bounce = 0.4, airDrag = 0.012, waterDrag = 1, righting = 0, spinDrag = 1.2 }) {
    this.id = nextId++;
    this.type = type;
    this.mass = mass;
    this.density = density;
    this.bounce = bounce;
    this.airDrag = airDrag;
    this.waterDrag = waterDrag;
    this.righting = righting;
    this.spinDrag = spinDrag;
    const mSum = circles.reduce((s, c) => s + (c.m ?? 1), 0);
    const bSum = circles.reduce((s, c) => s + (c.b ?? c.m ?? 1), 0);
    this.circles = circles.map((c) => ({ x: c.x ?? 0, y: c.y ?? 0, r: c.r, m: (c.m ?? 1) / mSum, b: (c.b ?? c.m ?? 1) / bSum, ghost: !!c.ghost, s: 0, wx: 0, wy: 0 }));
    // everything is measured from the centre of mass; (ox, oy) is where the model's own
    // origin sits
    let cx = 0;
    let cy = 0;
    for (const c of this.circles) {
      cx += c.x * c.m;
      cy += c.y * c.m;
    }
    this.inertia = 0;
    this.radius = 0;
    for (const c of this.circles) {
      c.x -= cx;
      c.y -= cy;
      const d2 = c.x * c.x + c.y * c.y;
      this.inertia += mass * c.m * (c.r * c.r * 0.5 + d2);
      this.radius = Math.max(this.radius, Math.sqrt(d2) + c.r);
    }
    this.ox = -cx;
    this.oy = -cy;
    this.x = 0;
    this.y = 0;
    this.vx = 0;
    this.vy = 0;
    this.a = 0; // angle
    this.w = 0; // spin
    // pushes from the body's own will (a swimming dolphin): accelerations, kept until changed
    this.ax = 0;
    this.ay = 0;
    this.alpha = 0;
    this.held = null; // { id, lx, ly, tx, ty }: the finger's grip
    this.sub = 0; // how much of it is under water (0 … 1)
    this.wet = false;
    this.onFloor = false;
    this.washed = 0; // being washed away by the big wave: the side it leaves by (−1 | 1)
    this.entering = false; // dropping in from above the picture: the top cushion lets it pass
    this.group = 0; // bodies of the same group (not 0) glide through each other: all that swims
    this.through = false; // for now it bumps into nothing at all (a dolphin on a leap to a ring)
    this.skip = null; // for a moment (until skipUntil) it does not bump into this one body
    this.skipUntil = 0;
    this.splashAt = -1;
    this.fx = 0;
    this.fy = 0;
    this.torque = 0;
    this.place();
  }

  // World positions of the circles.
  place() {
    const cos = Math.cos(this.a);
    const sin = Math.sin(this.a);
    for (const c of this.circles) {
      c.wx = this.x + c.x * cos - c.y * sin;
      c.wy = this.y + c.x * sin + c.y * cos;
    }
  }

  // Where the model's origin is right now.
  modelX() {
    return this.x + this.ox * Math.cos(this.a) - this.oy * Math.sin(this.a);
  }

  modelY() {
    return this.y + this.ox * Math.sin(this.a) + this.oy * Math.cos(this.a);
  }

  push(fx, fy, px, py) {
    this.fx += fx;
    this.fy += fy;
    this.torque += (px - this.x) * fy - (py - this.y) * fx;
  }

  // A sudden shove at a point (a collision).
  impulse(jx, jy, px, py, heavy = 1) {
    this.vx += (jx / this.mass) * heavy;
    this.vy += (jy / this.mass) * heavy;
    this.w += (((px - this.x) * jy - (py - this.y) * jx) / this.inertia) * heavy;
  }
}

export class Physics {
  constructor(water) {
    this.water = water;
    this.bodies = [];
    // the cushions: well inside the edges of the picture (see Bay.layout)
    this.bounds = { xMin: -8, xMax: 8, yMax: 5 };
    this.floorAt = () => -5.5;
    this.acc = 0;
    this.t = 0;
    this.bad = 0; // bodies that had to be rescued from a bad number (the tests want 0)
    this.onSplash = null; // (body, x, speed, entering) => void
    this.onHit = null; // (a, b, speed, x, y) => void
    this.onBump = null; // (body, speed) => void — it hit the floor
  }

  add(body) {
    this.bodies.push(body);
    return body;
  }

  remove(body) {
    const i = this.bodies.indexOf(body);
    if (i >= 0) this.bodies.splice(i, 1);
  }

  // ---------------------------------------------------------------- fingers

  // A finger takes hold of a body at the world point (wx, wy).
  grab(body, id, wx, wy) {
    const dx = wx - body.x;
    const dy = wy - body.y;
    const cos = Math.cos(body.a);
    const sin = Math.sin(body.a);
    // not right at the rim: a body held by its very edge whirls about
    let lx = dx * cos + dy * sin;
    let ly = -dx * sin + dy * cos;
    const far = Math.hypot(lx, ly);
    const most = body.radius * 0.8;
    if (far > most) {
      lx *= most / far;
      ly *= most / far;
    }
    body.held = { id, lx, ly, tx: wx, ty: wy };
    body.washed = 0; // the big wave never takes what a finger holds
  }

  // Where a grip may pull a body: never out past the cushions.
  moveGrab(body, wx, wy) {
    if (!body.held) return;
    const b = this.bounds;
    const m = body.radius * 0.9;
    body.held.tx = Math.min(Math.max(wx, b.xMin + m), b.xMax - m);
    body.held.ty = Math.min(Math.max(wy, this.floorAt(wx) + m), b.yMax - m);
  }

  // Let go — with the finger's speed, so things can be thrown.
  release(body, vx = null, vy = null) {
    body.held = null;
    if (vx === null || !Number.isFinite(vx + vy)) return;
    const speed = Math.hypot(vx, vy);
    const k = speed > TUNE.throwMax ? TUNE.throwMax / speed : 1;
    body.vx = vx * k;
    body.vy = vy * k;
  }

  // ---------------------------------------------------------------- a frame

  step(dt) {
    this.acc += dt;
    let n = 0;
    while (this.acc >= STEP && n < MAX_SUBSTEPS) {
      this.substep(STEP);
      this.acc -= STEP;
      n++;
    }
    if (this.acc >= STEP) this.acc = 0; // a slow frame: time simply runs a little slower
  }

  substep(dt) {
    this.t += dt;
    this.water.step(dt);
    for (const b of this.bodies) this.forces(b, dt);
    for (const b of this.bodies) this.integrate(b, dt);
    this.collide();
    for (const b of this.bodies) this.contain(b, dt);
  }

  forces(b, dt) {
    const water = this.water;
    const GRAVITY = TUNE.gravity;
    const WALL_K = TUNE.wallK;
    const WALL_C = TUNE.wallC;
    b.fx = 0;
    b.fy = -GRAVITY * b.mass;
    b.torque = 0;
    b.place();
    let sub = 0;
    for (const c of b.circles) {
      const level = water.heightAt(c.wx);
      const frac = Math.min(Math.max((level - (c.wy - c.r)) / (2 * c.r), 0), 1);
      const s = frac * frac * (3 - 2 * frac);
      c.s = s;
      sub += s * c.b;
      // speed of this part of the body
      const rx = c.wx - b.x;
      const ry = c.wy - b.y;
      const px = b.vx - b.w * ry;
      const py = b.vy + b.w * rx;
      const m = b.mass * c.m;
      if (s > 0) {
        // buoyancy: the weight of the water it pushes aside
        b.push(0, ((GRAVITY * b.mass * c.b) / b.density) * s, c.wx, c.wy);
        // drag against the water's own motion (waves lift and rock what floats; the big wave
        // carries things along)
        const near = Math.exp(-Math.max(level - c.wy, 0) / 1.6);
        const wvy = water.velAt(c.wx) * near;
        const wvx = water.wave ? water.wave.dir * 5.5 * (water.hump(c.wx) / 1.55) * near : 0;
        const relX = px - wvx;
        const relY = py - wvy;
        const k = b.waterDrag * (1.7 + 0.32 * Math.hypot(relX, relY)) * s * m;
        b.push(-relX * k, -relY * k, c.wx, c.wy);
        // What crosses the surface makes waves: that costs it speed, and the water it pushes
        // aside rises around it (sinking in lifts the water, so it is carried all the more —
        // the other way round the two would rock each other for ever).
        if (frac > 0.03 && frac < 0.97) {
          const edge = 4 * frac * (1 - frac);
          // (strong for gentle bobbing, so floating things settle; weak for something
          // shooting up from below, so a ball pushed under still pops out of the water)
          b.push(-relX * m * 1.5 * edge, (-relY * m * TUNE.resist * edge) / (1 + Math.abs(relY) / 2.5), c.wx, c.wy);
          const size = Math.min(c.r / 0.5, 1.4);
          water.disturb(c.wx, c.r * 1.5, -relY * TUNE.lift * edge * size * dt);
          if (Math.abs(relX) > 0.6) {
            const dir = Math.sign(relX);
            water.disturb(c.wx + dir * c.r, c.r * 0.6, Math.abs(relX) * 2.2 * edge * size * dt);
            water.disturb(c.wx - dir * c.r, c.r * 0.6, -Math.abs(relX) * 1.4 * edge * size * dt);
          }
        }
      }
      if (s < 1) {
        const k = b.airDrag * Math.hypot(px, py) * (1 - s) * m;
        b.push(-px * k, -py * k, c.wx, c.wy);
      }
      // the cushions at the sides and the top
      const bo = this.bounds;
      const left = bo.xMin - (c.wx - c.r);
      if (left > 0 && b.washed >= 0) b.push(m * (WALL_K * left * (1 + 1.5 * left) - WALL_C * Math.min(px, 0)), 0, c.wx, c.wy);
      const right = c.wx + c.r - bo.xMax;
      if (right > 0 && b.washed <= 0) b.push(-m * (WALL_K * right * (1 + 1.5 * right) + WALL_C * Math.max(px, 0)), 0, c.wx, c.wy);
      const top = c.wy + c.r - bo.yMax;
      // (the top is a pillow: it stops what flies up and lets it sink back, without a bounce
      // and without setting it spinning)
      if (top > 0 && !b.entering) b.fy -= m * Math.max(WALL_K * top * (1 + 1.5 * top) + WALL_C * py, 0);
    }
    // breaking the surface: a splash
    const wet = sub > 0.03;
    if (wet !== b.wet) {
      const rel = b.vy - water.velAt(b.x);
      if (wet && rel < -1.2) {
        water.disturb(b.x, b.radius * 0.8, rel * 0.42 * Math.min(b.radius, 1.2));
        if (this.t - b.splashAt > 0.18) {
          b.splashAt = this.t;
          this.onSplash?.(b, b.x, -rel, true);
        }
      } else if (!wet && rel > 3.5) {
        water.disturb(b.x, b.radius * 0.8, rel * 0.2 * Math.min(b.radius, 1.2));
        if (this.t - b.splashAt > 0.18) {
          b.splashAt = this.t;
          this.onSplash?.(b, b.x, rel, false);
        }
      }
      b.wet = wet;
    }
    b.sub = sub;

    // floating things lie the way the water lies, and whatever spins comes to rest
    if (b.righting > 0 && !b.held) {
      const lean = Math.atan(water.slopeAt(b.x)) * 0.7;
      b.torque -= b.inertia * b.righting * Math.sin(b.a - lean) * Math.max(sub, b.onFloor ? 0.5 : 0);
    }
    b.torque -= b.inertia * b.w * b.spinDrag * (0.15 + sub * 2.2);

    // the finger's grip: a stiff, damped spring at the point it took hold of
    const g = b.held;
    if (g) {
      const cos = Math.cos(b.a);
      const sin = Math.sin(b.a);
      const rx = g.lx * cos - g.ly * sin;
      const ry = g.lx * sin + g.ly * cos;
      const px = b.vx - b.w * ry;
      const py = b.vy + b.w * rx;
      let ax = TUNE.grabK * (g.tx - (b.x + rx)) - TUNE.grabC * px;
      let ay = TUNE.grabK * (g.ty - (b.y + ry)) - TUNE.grabC * py + GRAVITY * TUNE.grabLift;
      const most = 900 / (Math.hypot(ax, ay) + 1e-6);
      if (most < 1) {
        ax *= most;
        ay *= most;
      }
      b.push(ax * b.mass, ay * b.mass, b.x + rx, b.y + ry);
      b.torque -= b.inertia * b.w * 5;
    }
  }

  integrate(b, dt) {
    b.vx += (b.fx / b.mass + b.ax) * dt;
    b.vy += (b.fy / b.mass + b.ay) * dt;
    b.w += (b.torque / b.inertia + b.alpha) * dt;
    const speed = Math.hypot(b.vx, b.vy);
    const MAX_SPEED = TUNE.maxSpeed;
    if (speed > MAX_SPEED) {
      b.vx *= MAX_SPEED / speed;
      b.vy *= MAX_SPEED / speed;
    }
    b.w = Math.min(Math.max(b.w, -TUNE.maxSpin), TUNE.maxSpin);
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.a += b.w * dt;
    if (!Number.isFinite(b.x + b.y + b.vx + b.vy + b.a + b.w)) {
      // should never happen — but a toddler must never lose a toy to a bad number
      this.bad++;
      b.x = (this.bounds.xMin + this.bounds.xMax) / 2;
      b.y = 1;
      b.vx = b.vy = b.w = b.a = 0;
    }
  }

  // Bodies bump into each other, circle against circle.
  collide() {
    const list = this.bodies;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const A = list[i];
        const B = list[j];
        if (A.washed || B.washed) continue; // what the big wave carries off glides past the others
        if (A.through || B.through) continue;
        if (A.group && A.group === B.group) continue;
        if ((A.skip === B && this.t < A.skipUntil) || (B.skip === A && this.t < B.skipUntil)) continue;
        const dx = B.x - A.x;
        const dy = B.y - A.y;
        const reach = A.radius + B.radius;
        if (dx * dx + dy * dy > reach * reach) continue;
        A.place();
        B.place();
        for (const ca of A.circles) {
          if (ca.ghost) continue;
          for (const cb of B.circles) {
            if (cb.ghost) continue;
            const nx0 = cb.wx - ca.wx;
            const ny0 = cb.wy - ca.wy;
            const rr = ca.r + cb.r;
            const d2 = nx0 * nx0 + ny0 * ny0;
            if (d2 >= rr * rr) continue;
            const d = Math.sqrt(d2) || 1e-4;
            const nx = d2 > 1e-8 ? nx0 / d : 0;
            const ny = d2 > 1e-8 ? ny0 / d : 1;
            const px = ca.wx + nx * ca.r;
            const py = ca.wy + ny * ca.r;
            // a held body gives way far less
            const ia = (A.held ? 0.12 : 1) / A.mass;
            const ib = (B.held ? 0.12 : 1) / B.mass;
            const rax = px - A.x;
            const ray = py - A.y;
            const rbx = px - B.x;
            const rby = py - B.y;
            const vn = (B.vx - B.w * rby - (A.vx - A.w * ray)) * nx + (B.vy + B.w * rbx - (A.vy + A.w * rax)) * ny;
            if (vn < 0) {
              const ca2 = rax * ny - ray * nx;
              const cb2 = rbx * ny - rby * nx;
              const e = (A.bounce + B.bounce) * 0.5;
              const jn = (-(1 + e) * vn) / (ia + ib + (ca2 * ca2) / A.inertia + (cb2 * cb2) / B.inertia);
              A.impulse(-jn * nx, -jn * ny, px, py, A.held ? 0.12 : 1);
              B.impulse(jn * nx, jn * ny, px, py, B.held ? 0.12 : 1);
              if (vn < -2.2) this.onHit?.(A, B, -vn, px, py);
            }
            // …and never stay inside each other
            const push = ((rr - d) * 0.7) / (ia + ib);
            A.x -= nx * push * ia;
            A.y -= ny * push * ia;
            B.x += nx * push * ib;
            B.y += ny * push * ib;
            A.place();
            B.place();
          }
        }
      }
    }
  }

  // The sandy floor, and a last safety net: nothing is ever lost outside the picture.
  contain(b, dt) {
    b.place();
    let deep = 0;
    for (const c of b.circles) deep = Math.max(deep, this.floorAt(c.wx) - (c.wy - c.r));
    b.onFloor = deep > -0.03;
    if (deep > 0) {
      b.y += deep;
      if (b.vy < 0) {
        if (b.vy < -2.5) this.onBump?.(b, -b.vy);
        b.vy = -b.vy * b.bounce * 0.6;
        if (b.vy < 0.6) b.vy = 0;
      }
      const grip = Math.exp(-5 * dt);
      b.vx *= grip;
      // a ball rolls along the sand, everything else comes to rest
      if (b.circles.length === 1) b.w += (-b.vx / b.circles[0].r - b.w) * (1 - grip);
      else b.w *= grip;
    }
    const bo = this.bounds;
    const slack = 1.1;
    if (b.washed >= 0 && b.x < bo.xMin - slack) {
      b.x = bo.xMin - slack;
      b.vx = Math.max(b.vx, 0);
    }
    if (b.washed <= 0 && b.x > bo.xMax + slack) {
      b.x = bo.xMax + slack;
      b.vx = Math.min(b.vx, 0);
    }
    if (b.entering) {
      if (b.y + b.radius < bo.yMax) b.entering = false; // it has come in over the top
    } else if (b.y > bo.yMax + slack) {
      b.y = bo.yMax + slack;
      b.vy = Math.min(b.vy, 0);
    }
  }
}
