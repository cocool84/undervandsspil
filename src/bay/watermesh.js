// How the bay's water is drawn. The picture is cut right through the water, like looking at
// an aquarium from the side: a see-through blue "front pane" hangs below the wave line (with
// a bright foam edge), so everything under water is tinted and everything above is not, and
// behind it the sea stretches away to the horizon. Both follow the wave simulation column by
// column (see water.js).

import * as THREE from 'three';
import { PRELUDE } from '../glsl/common.js';
import { withShared } from '../core/uniforms.js';

export const FRONT_Z = 1.7; // the pane: just in front of everything that plays
// rows of the sea behind it: how far back, and how much of the waves is left there
const ROWS = [
  [FRONT_Z, 1],
  [0.6, 1],
  [-0.8, 1],
  [-2.6, 0.75],
  [-6, 0.45],
  [-14, 0.2],
  [-40, 0.05],
  [-140, 0],
  [-460, 0],
];

const SEA_VERT = /* glsl */ `
attribute vec2 aWave; // height, slope
varying vec3 vWpos;
varying float vSlope;
void main() {
  vec3 p = position;
  p.y = aWave.x;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWpos = wp.xyz;
  vSlope = aWave.y;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SEA_FRAG = /* glsl */ `
${PRELUDE}
uniform vec3 uSkyTop;
uniform vec3 uSkyHorizon;
uniform vec3 uSunView;
varying vec3 vWpos;
varying float vSlope;
void main() {
  vec3 toCam = cameraPosition - vWpos;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  vec2 p = vWpos.xz;
  // little ripples, flatter and calmer far away
  float calm = 1.0 - smoothstep(30.0, 200.0, dist);
  float n = snoise(vec2(p.x * 0.7 + uTime * 0.22, p.y * 1.9 - uTime * 0.5)) * 0.6 + snoise(vec2(p.x * 2.3 - uTime * 0.35, p.y * 5.2 + uTime * 0.8)) * 0.3;
  vec3 N = normalize(vec3(-vSlope * 1.1 + n * 0.22 * calm, 1.0, n * 0.3 * calm));
  float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
  vec3 water = mix(uWaterMid, uWaterTop, 0.35 + 0.25 * n * calm);
  vec3 sky = mix(uSkyHorizon, uSkyTop, 0.25);
  vec3 col = mix(water, sky, clamp(0.25 + 0.7 * fres, 0.0, 1.0));
  // the sun (or the moon) glittering on the waves
  vec3 H = normalize(uSunView + V);
  float glint = pow(max(dot(N, H), 0.0), 140.0);
  col += uSunGlow * glint * (2.4 - 1.2 * uNight) * (0.4 + 0.6 * calm);
  // far away it melts into the haze at the horizon
  col = mix(col, uSkyHorizon, smoothstep(45.0, 420.0, dist) * 0.92);
  gl_FragColor = vec4(col, 1.0);
}
`;

const PANE_VERT = /* glsl */ `
attribute float aTop; // the wave line above this point
varying vec3 vWpos;
varying float vTop;
void main() {
  vec3 p = position;
  if (p.y > -1.0) p.y = aTop;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWpos = wp.xyz;
  vTop = aTop;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const PANE_FRAG = /* glsl */ `
${PRELUDE}
varying vec3 vWpos;
varying float vTop;
void main() {
  float d = vTop - vWpos.y;                       // how far below the wave line
  float foam = smoothstep(0.1, 0.025, d);
  float shine = exp(-d * 2.4);
  // a clear blue that deepens downwards, with a band of light just under the surface
  vec3 tint = mix(uWaterMid, uWaterDeep, clamp(d / 9.0, 0.0, 0.6));
  float a = 0.1 + 0.12 * clamp(d / 6.0, 0.0, 1.0);
  vec3 col = tint * a + uWaterTop * shine * 0.1;
  a += shine * 0.1;
  // a wave standing up against the sky is a body of water, not just a line
  float tall = smoothstep(0.05, 0.7, vWpos.y);
  col = mix(col, mix(uWaterMid, uWaterTop, 0.35 + 0.3 * shine) * 0.82, tall * 0.8);
  a = mix(a, 0.82, tall * 0.8);
  vec3 edge = mix(vec3(0.92, 1.0, 1.0), vec3(0.5, 0.72, 1.0), uNight) * (1.0 - 0.45 * uNight);
  col = mix(col, edge, foam * 0.9);
  a = mix(a, 1.0, foam * 0.9);
  gl_FragColor = vec4(col, a);                    // premultiplied
}
`;

export class WaterMesh {
  // sky: the uniforms { uSkyTop, uSkyHorizon, uSunView } shared with the sky (see scenery.js)
  constructor(water, sky) {
    this.water = water;
    const n = water.n;
    const rows = ROWS.length;

    // the sea: a grid that fans out towards the horizon
    const sea = new THREE.BufferGeometry();
    this.seaPos = new THREE.BufferAttribute(new Float32Array(n * rows * 3), 3);
    this.seaWave = new THREE.BufferAttribute(new Float32Array(n * rows * 2), 2);
    this.seaWave.setUsage(THREE.DynamicDrawUsage);
    const index = [];
    for (let r = 0; r < rows - 1; r++) {
      for (let i = 0; i < n - 1; i++) {
        const a = r * n + i;
        const b = a + n;
        index.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    sea.setIndex(index);
    sea.setAttribute('position', this.seaPos);
    sea.setAttribute('aWave', this.seaWave);
    this.sea = new THREE.Mesh(sea, new THREE.ShaderMaterial({ name: 'BaySea', uniforms: withShared(sky), vertexShader: SEA_VERT, fragmentShader: SEA_FRAG }));
    this.sea.frustumCulled = false;

    // the front pane: from the wave line down
    const pane = new THREE.BufferGeometry();
    this.panePos = new THREE.BufferAttribute(new Float32Array(n * 2 * 3), 3);
    this.paneTop = new THREE.BufferAttribute(new Float32Array(n * 2), 1);
    this.paneTop.setUsage(THREE.DynamicDrawUsage);
    const paneIndex = [];
    for (let i = 0; i < n - 1; i++) paneIndex.push(i, i + n, i + 1, i + 1, i + n, i + n + 1);
    pane.setIndex(paneIndex);
    pane.setAttribute('position', this.panePos);
    pane.setAttribute('aTop', this.paneTop);
    this.pane = new THREE.Mesh(
      pane,
      new THREE.ShaderMaterial({
        name: 'BayPane',
        uniforms: withShared(),
        vertexShader: PANE_VERT,
        fragmentShader: PANE_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendEquation: THREE.AddEquation,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      }),
    );
    this.pane.frustumCulled = false;
    this.pane.renderOrder = 4;
    this.span = null;
    this.layout();
  }

  get objects() {
    return [this.sea, this.pane];
  }

  // Lay the columns out over the stretch of water that is simulated (again after a resize).
  layout() {
    const w = this.water;
    const key = `${w.x0}:${w.x1}`;
    if (key === this.span) return;
    this.span = key;
    const n = w.n;
    const mid = (w.x0 + w.x1) / 2;
    ROWS.forEach(([z], r) => {
      const wide = 1 + Math.max(0, -z - 1.5) / 10; // the grid widens with the view
      for (let i = 0; i < n; i++) this.seaPos.setXYZ(r * n + i, mid + (w.columnX(i) - mid) * wide, 0, z);
    });
    for (let i = 0; i < n; i++) {
      this.panePos.setXYZ(i, w.columnX(i), 0, FRONT_Z);
      this.panePos.setXYZ(i + n, w.columnX(i), -60, FRONT_Z);
    }
    this.seaPos.needsUpdate = true;
    this.panePos.needsUpdate = true;
  }

  // Once per frame, after the simulation: follow the waves.
  update() {
    this.layout();
    const w = this.water;
    const n = w.n;
    const h = w.refresh();
    for (let i = 0; i < n; i++) {
      const slope = (h[Math.min(i + 1, n - 1)] - h[Math.max(i - 1, 0)]) / (2 * w.dx);
      for (let r = 0; r < ROWS.length; r++) {
        const keep = ROWS[r][1];
        this.seaWave.setXY(r * n + i, h[i] * keep, slope * keep);
      }
      this.paneTop.setX(i, h[i]);
      this.paneTop.setX(i + n, h[i]);
    }
    this.seaWave.needsUpdate = true;
    this.paneTop.needsUpdate = true;
  }
}
