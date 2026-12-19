// What you see around the dolphin bay: the sky with the sun (at night the moon and stars),
// drifting clouds, a little island with a lighthouse whose lamp sweeps round at night — and,
// under water, the sandy floor with a few rocks, some sea grass, rays of light and plankton.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PRELUDE } from '../glsl/common.js';
import { U, withShared } from '../core/uniforms.js';
import { fbm3 } from '../util/noise.js';
import { mulberry32 } from '../util/rng.js';
import { createSand, setBayFloor } from '../world/sand.js';
import { createRocks } from '../world/rocks.js';
import { createSeaweed } from '../world/seaweed.js';
import { Plankton } from '../particles/plankton.js';
import { colorize, createThingMaterial } from './things.js';

// ---------------------------------------------------------------- the sky

const col = (hex) => new THREE.Color(hex);
const SKY_DAY = { top: col('#2f8fe6'), horizon: col('#b4e4fb') };
const SKY_NIGHT = { top: col('#070f33'), horizon: col('#1b3a7a') };

// Shared by the sky, the clouds and the sea (which mirrors it). The sun in the picture is a
// friendly decoration: low on the left, where it can be seen in both orientations.
export const SKY = {
  uSkyTop: { value: new THREE.Color() },
  uSkyHorizon: { value: new THREE.Color() },
  uSunView: { value: new THREE.Vector3(-0.2, 0.155, -1).normalize() },
};

export function updateSky() {
  const n = U.uNight.value;
  SKY.uSkyTop.value.copy(SKY_DAY.top).lerp(SKY_NIGHT.top, n);
  SKY.uSkyHorizon.value.copy(SKY_DAY.horizon).lerp(SKY_NIGHT.horizon, n);
}

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vDir = wp.xyz - cameraPosition;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SKY_FRAG = /* glsl */ `
${PRELUDE}
uniform vec3 uSkyTop;
uniform vec3 uSkyHorizon;
uniform vec3 uSunView;
varying vec3 vDir;
void main() {
  vec3 dir = normalize(vDir);
  if (dir.y < 0.0) {
    // below the horizon the sea covers the sky: what shows here is the deep water
    gl_FragColor = vec4(waterColor(dir), 1.0);
    return;
  }
  vec3 c = mix(uSkyHorizon, uSkyTop, smoothstep(0.0, 0.5, dir.y));
  float s = dot(dir, uSunView);
  // the sun by day…
  float disc = smoothstep(0.99945, 0.9996, s);
  vec3 sun = vec3(2.3, 2.0, 1.2) * disc + vec3(1.0, 0.85, 0.55) * (pow(max(s, 0.0), 260.0) * 0.32 + pow(max(s, 0.0), 30.0) * 0.07);
  // …the moon and twinkling stars by night
  float moonDisc = smoothstep(0.9996, 0.99972, s);
  vec3 moon = vec3(1.15, 1.2, 1.3) * moonDisc + vec3(0.5, 0.62, 0.9) * (pow(max(s, 0.0), 300.0) * 0.3 + pow(max(s, 0.0), 40.0) * 0.06);
  vec2 g = dir.xy / (abs(dir.z) + 0.35) * 52.0;
  vec2 cell = floor(g);
  float h = hash12(cell);
  vec2 at = fract(g) - 0.5 - (hash22(cell + 3.7) - 0.5) * 0.6;
  float star = step(0.88, h) * smoothstep(0.075, 0.0, length(at)) * (0.55 + 0.45 * sin(uTime * (1.0 + h * 3.0) + h * 50.0));
  c += mix(sun, moon + vec3(0.9, 0.95, 1.0) * star * 1.3 * (1.0 - moonDisc), uNight);
  gl_FragColor = vec4(c, 1.0);
}
`;

function createSky() {
  const mat = new THREE.ShaderMaterial({ name: 'BaySky', uniforms: withShared(SKY), vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, depthTest: false });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(450, 32, 16), mat);
  mesh.renderOrder = -1000;
  mesh.frustumCulled = false;
  return mesh;
}

// ---------------------------------------------------------------- clouds

// (the clouds drift round a stretch this wide; clouds.js works out the same drift)
export const CLOUD_SPAN = 110;
export const cloudSeed = (i) => (i * 0.37 + 0.2) % 1;

const CLOUD_VERT = /* glsl */ `
uniform float uTime;
attribute vec4 aCloud; // x, y, z, size
attribute float aSeed;
attribute float aSquash; // a tap squashes it flat and wide, then it wobbles back (see clouds.js)
varying vec2 vP;
varying float vSeed;
varying float vEdge;
void main() {
  float span = ${CLOUD_SPAN.toFixed(1)};
  float x = mod(aCloud.x + uTime * (0.25 + aSeed * 0.3) + span * 0.5, span) - span * 0.5;
  vEdge = smoothstep(span * 0.5, span * 0.5 - 8.0, abs(x));
  vec3 wp = vec3(x, aCloud.y, aCloud.z) + vec3(position.x * 3.8 * (1.0 + 0.26 * aSquash), position.y * 2.0 * (1.0 - 0.42 * aSquash) - 0.4 * aSquash, 0.0) * aCloud.w;
  vP = position.xy * vec2(3.8, 2.0);
  vSeed = aSeed;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

const CLOUD_FRAG = /* glsl */ `
uniform float uNight;
uniform vec3 uSkyHorizon;
varying vec2 vP;
varying float vSeed;
varying float vEdge;
float puff(vec2 p, vec2 c, float r) { return length(p - c) - r; }
void main() {
  float k = 0.85 + 0.3 * vSeed;
  float d = puff(vP, vec2(-1.0, -0.2), 0.5 * k);
  d = min(d, puff(vP, vec2(-0.35, 0.12), 0.72));
  d = min(d, puff(vP, vec2(0.45, 0.02), 0.66 / k));
  d = min(d, puff(vP, vec2(1.08, -0.22), 0.46 * k));
  d = max(d, -(vP.y + 0.52));                          // a flat bottom
  float a = smoothstep(0.05, -0.05, d) * vEdge;
  if (a < 0.004) discard;
  vec3 c = mix(mix(vec3(0.7, 0.8, 0.92), uSkyHorizon, 0.35), vec3(0.93), smoothstep(-0.5, 0.35, vP.y + d * 0.4));
  c *= mix(vec3(1.0), vec3(0.24, 0.3, 0.46), uNight);
  gl_FragColor = vec4(c * a, a);                       // premultiplied
}
`;

// x, y, z, size
export const CLOUDS = [
  [-30, 9.5, -72, 2.3],
  [-6, 15.5, -80, 2.9],
  [20, 11.5, -76, 2.1],
  [44, 17, -84, 3.1],
  [-48, 20, -88, 3.3],
];

function createClouds() {
  const quad = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute('position', quad.attributes.position);
  geo.setAttribute('aCloud', new THREE.InstancedBufferAttribute(new Float32Array(CLOUDS.flat()), 4));
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(CLOUDS.map((_, i) => cloudSeed(i))), 1));
  geo.setAttribute('aSquash', new THREE.InstancedBufferAttribute(new Float32Array(CLOUDS.length), 1));
  geo.instanceCount = CLOUDS.length;
  const mat = new THREE.ShaderMaterial({
    name: 'BayClouds',
    uniforms: { uTime: U.uTime, uNight: U.uNight, uSkyHorizon: SKY.uSkyHorizon },
    vertexShader: CLOUD_VERT,
    fragmentShader: CLOUD_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -900;
  return mesh;
}

// ---------------------------------------------------------------- the island and its lighthouse

export const LIGHTHOUSE = { x: 12.6, z: -42, foot: 2.25, lamp: 8.75 };

function createCoast(material) {
  const parts = [];
  // the island: a rocky hump with a sandy shore and grass on top
  const hill = new THREE.SphereGeometry(1, 44, 26);
  const pos = hill.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const k = 1 + 0.13 * fbm3(v.x * 2.1 + 4.2, v.y * 2.1, v.z * 2.1 - 1.7, 3);
    // (under water it spreads out and goes on down into the deep, like the foot of a mountain)
    const foot = v.y < 0 ? 1 + Math.pow(-v.y, 0.7) * 1.7 : 1;
    pos.setXYZ(i, v.x * k * 11.5 * foot, v.y * k * (v.y < 0 ? 17 : 3.5), v.z * k * 7 * foot);
  }
  hill.translate(LIGHTHOUSE.x + 1.2, -1.0, LIGHTHOUSE.z);
  hill.computeVertexNormals();
  parts.push(
    colorize(hill, (p) => {
      const n = fbm3(p.x * 0.5, p.y * 0.9, p.z * 0.5, 2);
      if (p.y < -0.35) return n > 0 ? '#3f7391' : '#4a809c'; // (under water: a quiet blue shape)
      if (p.y < 0.4) return '#f3e2b4';
      if (p.y < 1.25 + n * 0.5) return n > 0.05 ? '#a39a8c' : '#b3a999';
      return n > 0 ? '#5fa84e' : '#74b85a';
    }),
  );
  const at = (g, y) => g.translate(LIGHTHOUSE.x, LIGHTHOUSE.foot + y, LIGHTHOUSE.z);
  // the tower: red and white bands
  const tower = at(new THREE.CylinderGeometry(0.62, 1.0, 5.6, 22, 10), 2.8);
  parts.push(colorize(tower, (p) => (Math.floor((p.y - LIGHTHOUSE.foot) / 1.12) % 2 ? '#ffffff' : '#f0483e')));
  parts.push(colorize(at(new THREE.CylinderGeometry(0.92, 0.86, 0.16, 22), 5.68), () => '#3b2a4a'));
  // the lantern room, its lamp and the red cap
  parts.push(colorize(at(new THREE.CylinderGeometry(0.5, 0.5, 0.8, 14), 6.16), () => ['#ffe89a', 1]));
  parts.push(colorize(at(new THREE.ConeGeometry(0.72, 0.66, 14), 6.89), () => '#e23d35'));
  parts.push(colorize(at(new THREE.SphereGeometry(0.1, 8, 6), 7.3), () => '#3b2a4a'));
  // the keeper's little house
  parts.push(colorize(new THREE.BoxGeometry(1.7, 1.0, 1.3).translate(LIGHTHOUSE.x + 2.3, LIGHTHOUSE.foot + 0.25, LIGHTHOUSE.z + 0.4), () => '#fff6e6'));
  parts.push(colorize(new THREE.ConeGeometry(1.35, 0.7, 4).rotateY(Math.PI / 4).scale(1, 1, 0.78).translate(LIGHTHOUSE.x + 2.3, LIGHTHOUSE.foot + 1.1, LIGHTHOUSE.z + 0.4), () => '#e23d35'));
  parts.push(colorize(new THREE.BoxGeometry(0.34, 0.34, 0.05).translate(LIGHTHOUSE.x + 2.3, LIGHTHOUSE.foot + 0.35, LIGHTHOUSE.z + 1.06), () => ['#ffe89a', 0.8]));
  const geo = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  geo.computeBoundingSphere();
  return new THREE.Mesh(geo, material);
}

const BEAM_VERT = /* glsl */ `
varying float vAlong;
varying float vAcross;
void main() {
  vAlong = uv.x;
  vAcross = uv.y;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const BEAM_FRAG = /* glsl */ `
uniform float uNight;
varying float vAlong;
varying float vAcross;
void main() {
  float a = (1.0 - vAlong) * (1.0 - abs(vAcross)) * 0.55 * uNight;
  gl_FragColor = vec4(vec3(1.0, 0.93, 0.66) * a, 0.0);
}
`;

// The lamp's beam: two flat cones of light crossing each other, turning slowly (night only).
function createBeam() {
  const L = 36;
  const W = 3.4;
  // four flat triangles from the lamp: to both sides, upright and lying
  const position = new Float32Array([0, 0, 0, L, -W, 0, L, W, 0, 0, 0, 0, L, 0, -W, L, 0, W, 0, 0, 0, -L, -W, 0, -L, W, 0, 0, 0, 0, -L, 0, -W, -L, 0, W]);
  const uv = new Float32Array([0, 0, 1, -1, 1, 1, 0, 0, 1, -1, 1, 1, 0, 0, 1, -1, 1, 1, 0, 0, 1, -1, 1, 1]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const mat = new THREE.ShaderMaterial({
    name: 'BayBeam',
    uniforms: { uNight: U.uNight },
    vertexShader: BEAM_VERT,
    fragmentShader: BEAM_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(LIGHTHOUSE.x, LIGHTHOUSE.lamp, LIGHTHOUSE.z);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  return mesh;
}

// ---------------------------------------------------------------- under water

// rocks: x, z, sx, sy, sz, detail — to the sides and at the back, the middle stays clear
const ROCKS = [
  [-9.4, -4.2, 2.2, 1.7, 2.0, 4],
  [9.8, -5.6, 2.6, 2.1, 2.2, 4],
  [-5.2, -8.2, 1.5, 1.1, 1.3, 3],
  [4.4, -8.6, 1.8, 1.3, 1.5, 3],
  [-13.5, -8.0, 3.0, 2.4, 2.6, 3],
  [14.5, -8.6, 3.2, 2.6, 2.8, 3],
];
const ROCK_COLORS = ['#a8a294', '#b9ad98', '#6c6f78', '#7fae5c', '#a8c56a'];
// short sea weed: x, z, count, radius, minH, maxH, palette
const KELP = [
  [-10.6, -6.6, 4, 1.0, 2.2, 3.8, 0],
  [10.8, -8.0, 4, 1.0, 2.2, 3.8, 1],
  [-3.4, -8.4, 3, 1.0, 2.0, 3.4, 1],
  [6.8, -7.6, 3, 1.0, 2.0, 3.4, 0],
];
const KELP_COLORS = [
  ['#2f8f5a', '#8fe27a'],
  ['#3a8a8a', '#8fe8d2'],
];
const GRASS = [[-6.4, -2.4, 10, 1.5], [5.6, -3.0, 10, 1.5], [-1.0, -5.2, 8, 1.4], [1.8, -1.8, 6, 1.0], [-12, -2.0, 8, 1.4], [12.6, -2.6, 8, 1.4]];

// The floor and its rocks, in one group: the bay sets its height to fit the picture (deeper
// water when the iPad is held upright). Build it with the bay's terrain switched on.
function createSeabed(r) {
  const group = new THREE.Group();
  const sand = createSand({ light: '#fff0cf', dark: '#ead2a2' });
  const rocks = createRocks(r, { big: ROCKS, arch: null, pebbles: { count: 46, x: [-12, 12], z: [-8, 5], clear: [] }, colors: ROCK_COLORS });
  sand.setOccluders(rocks.occluders);
  group.add(sand.mesh, rocks.mesh);
  return group;
}

// The sea weed stands where it is planted (its shader takes no notice of a group that moves),
// so it is planted anew whenever the floor's height changes — the same plants every time.
function plantWeed(group, floorY) {
  for (const mesh of [...group.children]) {
    group.remove(mesh);
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
  setBayFloor(floorY);
  const weed = createSeaweed(mulberry32(2029), { kelp: KELP, grass: GRASS, palettes: KELP_COLORS, clear: [] });
  setBayFloor(0);
  group.add(...weed.meshes);
}

// ---------------------------------------------------------------- all of it

export function createScenery(r) {
  const matt = createThingMaterial(0.05);
  const sky = createSky();
  const clouds = createClouds();
  const coast = createCoast(matt);
  const beam = createBeam();
  const seabed = createSeabed(r);
  const weed = new THREE.Group();
  let floor = null;
  let plantings = 0;
  const plankton = new Plankton(700);
  plankton.material.uniforms.uBox.value.set(40, 11, 22);
  plankton.material.uniforms.uBoxCenter.value.set(0, -6, -2);
  updateSky();
  return {
    seabed,
    plankton,
    beam,
    clouds,
    objects: [sky, clouds, coast, beam, seabed, weed, plankton.points],
    // How high the sandy floor lies (the bay fits it to the picture).
    setFloor(y) {
      if (y === floor) return; // (asked on every visit; the floor only moves when the iPad is turned)
      floor = y;
      seabed.position.y = y;
      plantWeed(weed, y);
      plantings++;
    },
    // how many times the sea weed has been planted (for the tests)
    planted: () => plantings,
    update(t, camera) {
      updateSky();
      sky.position.copy(camera.position);
      beam.visible = U.uNight.value > 0.02;
      beam.rotation.y = t * 0.7;
    },
  };
}
