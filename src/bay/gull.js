// The gull of the dolphin bay: now and then it flies across the sky with something in its
// beak — a toy or a little fish — and drops it somewhere over the water. A tap startles it:
// it flaps, squawks kindly and lets go at once. It is far too quick to be caught. One small
// model (body and two wings, the toys' own material), built once and simply hidden between
// its flights.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Spring } from '../util/math.js';
import { colorize } from './things.js';
import { TUNE } from './tuning.js';

function bodyGeometry() {
  const part = (g, color) => colorize(g, typeof color === 'function' ? color : () => color);
  const parts = [
    part(new THREE.SphereGeometry(0.34, 18, 12).scale(1.55, 0.82, 0.8), (p) => (p.y > 0.06 ? '#8fa3bd' : '#e9eef5')),
    part(new THREE.SphereGeometry(0.22, 14, 10).translate(0.5, 0.2, 0), '#dde4ee'),
    part(new THREE.ConeGeometry(0.085, 0.34, 10).rotateZ(-Math.PI / 2).translate(0.84, 0.16, 0), '#ff9a1f'),
    part(new THREE.ConeGeometry(0.17, 0.42, 8).rotateZ(Math.PI / 2).scale(1, 0.45, 1).translate(-0.62, 0.02, 0), '#3b4a63'),
    // big dark eyes with a glint (small ones drown in the glow of the white head by day)
    part(new THREE.SphereGeometry(0.085, 12, 10).translate(0.6, 0.27, 0.175), '#0b0d14'),
    part(new THREE.SphereGeometry(0.085, 12, 10).translate(0.6, 0.27, -0.175), '#0b0d14'),
    part(new THREE.SphereGeometry(0.028, 8, 6).translate(0.64, 0.31, 0.245), '#ffffff'),
    part(new THREE.SphereGeometry(0.028, 8, 6).translate(0.64, 0.31, -0.245), '#ffffff'),
    // two little feet tucked up behind
    part(new THREE.SphereGeometry(0.06, 8, 6).scale(1.6, 0.6, 1).translate(-0.2, -0.27, 0.1), '#ffb02e'),
    part(new THREE.SphereGeometry(0.06, 8, 6).scale(1.6, 0.6, 1).translate(-0.2, -0.27, -0.1), '#ffb02e'),
  ];
  const geo = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  geo.computeBoundingSphere();
  return geo;
}

// One wing, from the shoulder (the origin) out along +z: white with a grey tip.
function wingGeometry() {
  const geo = colorize(new THREE.SphereGeometry(0.5, 14, 8).scale(0.52, 0.09, 1).translate(-0.02, 0, 0.5), (p) => (p.z > 0.74 ? '#2c3950' : '#8fa3bd'));
  geo.computeBoundingSphere();
  return geo;
}

const SIZE = 1.9; // a big, friendly gull: easy to see against the sky and easy to tap
const TURN = 0.4; // seen from the side, turned a little towards the child

export class Gull {
  constructor(material) {
    this.group = new THREE.Group();
    this.group.scale.setScalar(SIZE);
    this.bodyMesh = new THREE.Mesh(bodyGeometry(), material);
    const wing = wingGeometry();
    this.wingL = new THREE.Mesh(wing, material); // towards the child
    this.wingR = new THREE.Mesh(wing, material);
    this.wingL.position.set(0.02, 0.14, 0.12);
    this.wingR.position.set(0.02, 0.14, -0.12);
    this.wingR.scale.z = -1;
    this.group.add(this.bodyMesh, this.wingL, this.wingR);
    this.group.visible = false;
    for (const m of [this.bodyMesh, this.wingL, this.wingR]) m.frustumCulled = false;
    this.flying = false;
    this.dir = 1;
    this.x = 0;
    this.y = 0;
    this.height = 3;
    this.t = 0;
    this.dropX = 0;
    this.cargo = null; // what hangs from its beak: { mesh, kind, item }
    this.startled = 0;
    this.hop = new Spring(0, 60, 7);
    this.flap = 0;
    this.wait = TUNE.gullFirst; // seconds until the next flight of its own
    this.flights = 0;
  }

  // Off it goes, from one side of the picture to the other.
  launch(view, inner, dir = Math.random() < 0.5 ? 1 : -1) {
    if (this.flying) return false;
    this.flying = true;
    this.flights++;
    this.dir = dir;
    this.x = dir > 0 ? view.xMin - 1.6 : view.xMax + 1.6;
    // in the lower half of the sky: under the sun's glare, in easy reach, and well away from
    // the top of the picture (the iPad's own swipes)
    this.height = inner.yMax * (0.36 + Math.random() * 0.2);
    this.t = Math.random() * 10;
    const span = inner.xMax - inner.xMin;
    this.dropX = inner.xMin + span * (0.2 + Math.random() * 0.6);
    this.startled = 0;
    this.group.visible = true;
    return true;
  }

  // A tap: startled, it lets go at once (see update).
  startle() {
    if (!this.flying) return;
    this.startled = 1.1;
    this.hop.kick(7);
  }

  // Past the place it chose, or startled: let go?
  get lettingGo() {
    return this.flying && this.cargo && (this.startled > 0 || (this.dir > 0 ? this.x >= this.dropX : this.x <= this.dropX));
  }

  // The tip of its beak, where the cargo hangs.
  cargoPoint(out) {
    return out.set(this.x + this.dir * 0.94 * SIZE * Math.cos(TURN), this.y + 0.13 * SIZE, 0);
  }

  update(dt, view) {
    if (!this.flying) return false;
    this.t += dt;
    this.startled = Math.max(this.startled - dt, 0);
    const quick = this.startled > 0 ? 1.6 : 1;
    this.x += this.dir * TUNE.gullSpeed * quick * dt;
    this.y = this.height + Math.sin(this.t * 1.7) * 0.3 + this.hop.update(dt) * 0.12;
    this.flap += dt * (this.startled > 0 ? 26 : 9.5);
    const beat = Math.sin(this.flap);
    this.wingL.rotation.x = -0.25 - beat * 0.85;
    this.wingR.rotation.x = 0.25 + beat * 0.85;
    const g = this.group;
    g.position.set(this.x, this.y + beat * 0.05, -0.6);
    // side on, turned a little towards the child; the nose tips with the wing beat
    g.rotation.set(0, this.dir > 0 ? -TURN : Math.PI + TURN, 0);
    this.bodyMesh.rotation.z = 0.08 + beat * 0.05;
    if (this.dir > 0 ? this.x > view.xMax + 1.8 : this.x < view.xMin - 1.8) {
      this.flying = false;
      g.visible = false;
      return true; // gone again
    }
    return false;
  }

  screenInfo(camera, width, height, out = new THREE.Vector3()) {
    out.set(this.x, this.y, -0.6).project(camera);
    return { flying: this.flying, x: (out.x * 0.5 + 0.5) * width, y: (-out.y * 0.5 + 0.5) * height, wx: this.x, wy: this.y, dir: this.dir, cargo: this.cargo ? this.cargo.kind : null };
  }
}
