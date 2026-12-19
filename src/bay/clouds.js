// The clouds of the dolphin bay can be tapped: a cloud squashes, wobbles — and a toy or a
// little fish drops out of it. They are drawn by a shader (see scenery.js), which lets them
// drift by themselves; here the same drift is worked out in plain numbers, so a finger can
// find them.

import * as THREE from 'three';
import { U } from '../core/uniforms.js';
import { Spring } from '../util/math.js';
import { CLOUDS, CLOUD_SPAN, cloudSeed } from './scenery.js';

const _p = new THREE.Vector3();
const _q = new THREE.Vector3();

export class Clouds {
  // `mesh`: the instanced cloud mesh (its aSquash attribute shows the squeeze).
  constructor(mesh) {
    this.mesh = mesh;
    this.attr = mesh.geometry.attributes.aSquash;
    this.springs = CLOUDS.map(() => new Spring(0, 90, 5));
    this.tappedAt = CLOUDS.map(() => -1e9);
  }

  // Where cloud i is right now (the same sum as in the shader).
  place(i, out) {
    const [x0, y, z, size] = CLOUDS[i];
    const t = U.uTime.value;
    const x = ((((x0 + t * (0.25 + cloudSeed(i) * 0.3) + CLOUD_SPAN * 0.5) % CLOUD_SPAN) + CLOUD_SPAN) % CLOUD_SPAN) - CLOUD_SPAN * 0.5;
    return out.set(x, y, z, size);
  }

  // Every cloud on the screen: its middle and half its width and height in px.
  screenInfo(camera, width, height) {
    const list = [];
    const at = new THREE.Vector4();
    for (let i = 0; i < CLOUDS.length; i++) {
      this.place(i, at);
      if (Math.abs(at.x) > CLOUD_SPAN * 0.5 - 6) continue; // fading in or out at the far ends
      _p.set(at.x, at.y - 0.1 * at.w, at.z).project(camera);
      _q.set(at.x + 1.75 * at.w, at.y - 0.1 * at.w, at.z).project(camera);
      if (_p.z > 1) continue;
      const rx = Math.abs(_q.x - _p.x) * 0.5 * width;
      list.push({ i, x: (_p.x * 0.5 + 0.5) * width, y: (-_p.y * 0.5 + 0.5) * height, rx, ry: rx * 0.5 });
    }
    return list;
  }

  // The cloud under a finger, generously (never less than `least` px to either side).
  pick(cx, cy, camera, width, height, least = 58) {
    let best = null;
    let bestScore = 1;
    for (const c of this.screenInfo(camera, width, height)) {
      // (not one that is only peeping in at an edge, nor in the top left corner, where
      // Safari keeps its own ✕)
      if (c.x < 45 || c.x > width - 45 || (c.x < 150 && c.y < 110)) continue;
      const score = Math.hypot((cx - c.x) / Math.max(c.rx * 1.15, least), (cy - c.y) / Math.max(c.ry * 1.25, least));
      if (score < bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return best;
  }

  squeeze(i, now) {
    this.springs[i].kick(9);
    this.tappedAt[i] = now;
  }

  update(dt) {
    let moving = false;
    for (let i = 0; i < this.springs.length; i++) {
      const s = this.springs[i];
      if (s.value === 0 && s.velocity === 0) continue;
      let v = s.update(Math.min(dt, 1 / 30));
      if (Math.abs(v) < 0.002 && Math.abs(s.velocity) < 0.02) {
        s.value = 0;
        s.velocity = 0;
        v = 0;
      }
      this.attr.array[i] = Math.max(-0.6, Math.min(v, 1));
      moving = true;
    }
    if (moving) this.attr.needsUpdate = true;
  }
}
