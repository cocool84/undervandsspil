// The toys of the dolphin bay: a beach ball, a rubber duck and a buoy. Each is one small
// mesh (colours baked into the vertices, one shared material) and a physics body made of
// circles: the ball is light and bouncy and rides high on the water, the duck and the buoy
// carry their weight low, so they always come upright again.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PRELUDE } from '../glsl/common.js';
import { withShared } from '../core/uniforms.js';
import { Spring } from '../util/math.js';
import { Body } from './physics.js';
import { TUNE } from './tuning.js';

const VERT = /* glsl */ `
attribute float aGlow;
varying vec3 vWpos;
varying vec3 vN;
varying vec3 vColor;
varying float vGlow;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWpos = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  vColor = color;
  vGlow = aGlow;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
${PRELUDE}
uniform float uGloss;
varying vec3 vWpos;
varying vec3 vN;
varying vec3 vColor;
varying float vGlow;
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vWpos);
  vec3 col = softShade(vColor, N, V, vWpos, 0.6, uGloss, 38.0, uGloss * 0.6, 0.6);
  col += vColor * vGlow * (0.2 + 1.8 * uNight);   // lamps: a glint by day, shining at night
  gl_FragColor = vec4(applyFog(col, vWpos), 1.0);
}
`;

// Shiny plastic for the toys (gloss 0.6), matt for rock, grass and walls (0.05).
export function createThingMaterial(gloss = 0.6) {
  return new THREE.ShaderMaterial({
    name: 'BayThing',
    uniforms: withShared({ uGloss: { value: gloss } }),
    vertexShader: VERT,
    fragmentShader: FRAG,
    vertexColors: true,
  });
}

const _c = new THREE.Color();
const _p = new THREE.Vector3();

// Give a geometry flat colours, triangle by triangle: pick(centre of the triangle) → colour
// (a hex string) or [colour, glow].
export function colorize(geometry, pick) {
  const geo = geometry.index ? geometry.toNonIndexed() : geometry;
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const glow = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i += 3) {
    _p.set(0, 0, 0);
    for (let k = 0; k < 3; k++) _p.add(new THREE.Vector3().fromBufferAttribute(pos, i + k));
    _p.multiplyScalar(1 / 3);
    const picked = pick(_p);
    const [hex, g] = Array.isArray(picked) ? picked : [picked, 0];
    _c.set(hex);
    for (let k = 0; k < 3; k++) {
      colors.set([_c.r, _c.g, _c.b], (i + k) * 3);
      glow[i + k] = g;
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aGlow', new THREE.BufferAttribute(glow, 1));
  geo.deleteAttribute('uv');
  if (geo !== geometry) geometry.dispose();
  return geo;
}

function merge(parts) {
  const geo = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  geo.computeBoundingSphere();
  return geo;
}

// ---------------------------------------------------------------- the three toys

const BALL_COLORS = [
  ['#ff4b4b', '#ffd23f', '#3fa9ff'],
  ['#ff5d8f', '#33e0d0', '#ffd23f'],
  ['#9b6bff', '#35d07f', '#ff8a3d'],
];

function ballGeometry(r, variant) {
  const colors = BALL_COLORS[variant % BALL_COLORS.length];
  const geo = colorize(new THREE.SphereGeometry(r, 30, 18), (p) => {
    if (Math.abs(p.y) > r * 0.93) return '#ffffff';
    const gore = Math.floor(((Math.atan2(p.z, p.x) + Math.PI) / (Math.PI * 2)) * 6) % 6;
    return gore % 2 ? '#ffffff' : colors[gore / 2];
  });
  geo.rotateX(0.95); // the white cap looks a little towards the child, so the spinning shows
  geo.rotateZ(0.4);
  return geo;
}

function duckGeometry() {
  const yellow = '#ffd23f';
  const orange = '#ff8a3d';
  const part = (g, color) => colorize(g, () => color);
  const body = new THREE.SphereGeometry(0.56, 22, 16).scale(1.18, 0.86, 0.92);
  const head = new THREE.SphereGeometry(0.34, 18, 14).translate(0.3, 0.56, 0);
  const beak = new THREE.ConeGeometry(0.15, 0.3, 12).rotateZ(-Math.PI / 2).scale(1, 0.6, 1.25).translate(0.68, 0.5, 0);
  const tail = new THREE.ConeGeometry(0.2, 0.36, 10).rotateZ(0.9).translate(-0.62, 0.24, 0);
  const wing = (side) => new THREE.SphereGeometry(0.3, 12, 10).scale(1.25, 0.72, 0.4).translate(-0.08, 0.06, side * 0.46);
  const eye = (side) => new THREE.SphereGeometry(0.062, 10, 8).translate(0.5, 0.66, side * 0.23);
  const glint = (side) => new THREE.SphereGeometry(0.024, 6, 6).translate(0.545, 0.69, side * 0.245);
  return merge([
    part(body, yellow),
    part(head, yellow),
    part(beak, orange),
    part(tail, yellow),
    part(wing(1), '#ffc21f'),
    part(wing(-1), '#ffc21f'),
    part(eye(1), '#221a30'),
    part(eye(-1), '#221a30'),
    part(glint(1), '#ffffff'),
    part(glint(-1), '#ffffff'),
  ]);
}

function buoyGeometry() {
  const profile = [[0.001, -0.82], [0.3, -0.72], [0.45, -0.42], [0.47, -0.08], [0.4, 0.12], [0.3, 0.34], [0.21, 0.6], [0.14, 0.74], [0.001, 0.76]].map(([x, y]) => new THREE.Vector2(x, y));
  const hull = colorize(new THREE.LatheGeometry(profile, 22), (p) => (p.y > 0.12 && p.y < 0.4 ? '#ffffff' : p.y < -0.5 ? '#ffffff' : '#ff4b4b'));
  const pole = colorize(new THREE.CylinderGeometry(0.04, 0.04, 0.3, 8).translate(0, 0.88, 0), () => '#dfe6f0');
  const lamp = colorize(new THREE.SphereGeometry(0.13, 12, 10).translate(0, 1.06, 0), () => ['#fff1a0', 1]);
  return merge([hull, pole, lamp]);
}

// size, weight and feel of each toy (see Body; the weights are set in tuning.js)
const SPECS = {
  ball: {
    geometry: (variant) => ballGeometry(0.8, variant),
    variants: BALL_COLORS.length,
    body: () => ({ circles: [{ r: 0.8 }], mass: TUNE.ballMass, density: TUNE.ballDensity, bounce: TUNE.ballBounce, airDrag: TUNE.ballAirDrag, spinDrag: 0.5 }),
  },
  duck: {
    geometry: duckGeometry,
    variants: 1,
    // (the third circle is ballast: weight deep down and no buoyancy, like a keel)
    body: () => ({ circles: [{ x: 0, y: 0, r: 0.55, m: 0.5, b: 0.8 }, { x: 0.3, y: 0.56, r: 0.33, m: 0.05, b: 0.2 }, { x: -0.04, y: -0.3, r: 0.15, m: 0.45, b: 0 }], mass: TUNE.duckMass, density: TUNE.duckDensity, bounce: TUNE.duckBounce, airDrag: 0.02, righting: 7 }),
  },
  buoy: {
    geometry: buoyGeometry,
    variants: 1,
    body: () => ({ circles: [{ x: 0, y: -0.35, r: 0.44, m: 0.45, b: 0.45 }, { x: 0, y: 0.42, r: 0.3, m: 0.1, b: 0.55 }, { x: 0, y: -0.62, r: 0.15, m: 0.45, b: 0 }], mass: TUNE.buoyMass, density: TUNE.buoyDensity, bounce: TUNE.buoyBounce, airDrag: 0.012, righting: 6 }),
  },
};
export const TOY_TYPES = Object.keys(SPECS);

const geometries = new Map();
function geometryFor(type, variant) {
  const key = `${type}-${variant}`;
  if (!geometries.has(key)) geometries.set(key, SPECS[type].geometry(variant));
  return geometries.get(key);
}

let born = 0;

export class Thing {
  constructor(type, material, variant = 0) {
    const spec = SPECS[type];
    this.type = type;
    this.born = born++; // the oldest are washed away first
    this.body = new Body({ type, ...spec.body() });
    this.body.thing = this;
    this.mesh = new THREE.Mesh(geometryFor(type, variant % spec.variants), material);
    this.z = ((this.born * 7) % 5) * 0.11 - 0.22; // a hair apart in depth: no flickering where two overlap
    this.squash = new Spring(1, 260, 11);
    // throw and catch (the ball): bumps in a row since a child last touched it, how high it
    // has been in this flight, and whether it is still on its way down from the sky
    this.rally = 0;
    this.peak = 0;
    this.fresh = false;
    this.sync(0);
  }

  get id() {
    return `${this.type}-${this.born}`;
  }

  // A bump or a tap: a little squash and stretch.
  boing(strength = 1) {
    this.squash.kick(-3.2 * strength);
  }

  sync(dt) {
    const b = this.body;
    const s = Math.min(Math.max(this.squash.update(dt), 0.7), 1.3);
    this.mesh.position.set(b.modelX(), b.modelY(), this.z);
    this.mesh.rotation.z = b.a;
    this.mesh.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s));
  }
}
