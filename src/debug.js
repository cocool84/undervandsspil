// Test hooks (window.__aq) and the ?debug overlay (fps, tier, draw calls).

import * as THREE from 'three';
import { flags } from './config.js';

export function installDebug(app) {
  const { core, quality } = app;
  const fps = { frames: 0, acc: 0, value: 0 };

  const api = {
    ready: false,
    state: app.state,
    perf() {
      return {
        fps: Math.round(fps.value),
        frameMs: Math.round(quality.ema * 10) / 10,
        tier: quality.tier,
        startTier: quality.startTier,
        dpr: core.size.dpr,
        sceneCalls: core.stats.sceneCalls,
        sceneTriangles: core.stats.sceneTriangles,
        totalCalls: core.renderer.info.render.calls,
        halfRate: quality.halfRate,
        history: quality.history,
        // what is held in memory (every world visited stays built)
        worlds: Object.keys(app.worlds).length,
        geometries: core.renderer.info.memory.geometries,
        textures: core.renderer.info.memory.textures,
        programs: core.renderer.info.programs?.length ?? 0,
      };
    },
    audioState: () => app.audio.state,
    fish: () => (app.world.school ? app.world.school.screenInfo(core.camera, window.innerWidth, window.innerHeight) : app.world.fishInfo(core.camera, window.innerWidth, window.innerHeight)),
    bubbles: () => app.world.bigBubbles?.screenInfo(core.camera, window.innerWidth, window.innerHeight) ?? [],
    whatIsAt: (x, y) => (app.world.play ? app.world.play.classify(x, y) : app.interaction.classify(x, y).type),
    // the dolphin bay: everything that can be dragged, with where it is on the screen
    things: () => app.world.screenInfo?.(core.camera, window.innerWidth, window.innerHeight) ?? [],
    // …and its clouds and its gull
    sky: () => app.world.skyInfo?.(core.camera, window.innerWidth, window.innerHeight) ?? null,
    start: () => app.start(),
    app, // internals for debugging from the console
    // The next rendered frame as a PNG data URL: the canvas's own pixels, for comparing pictures.
    capture() {
      return new Promise((resolve) => {
        app.afterRender = () => resolve(core.renderer.domElement.toDataURL('image/png'));
      });
    },
    // Grab the next rendered frame and return simple luminance stats (blank-frame check).
    snapshotStats() {
      return new Promise((resolve) => {
        app.afterRender = () => {
          const src = core.renderer.domElement;
          const c = document.createElement('canvas');
          c.width = 96;
          c.height = 64;
          const g = c.getContext('2d', { willReadFrequently: true });
          g.drawImage(src, 0, 0, c.width, c.height);
          const d = g.getImageData(0, 0, c.width, c.height).data;
          let sum = 0;
          let sum2 = 0;
          const n = d.length / 4;
          for (let i = 0; i < d.length; i += 4) {
            const l = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
            sum += l;
            sum2 += l * l;
          }
          const mean = sum / n;
          resolve({ mean, std: Math.sqrt(Math.max(sum2 / n - mean * mean, 0)) });
        };
      });
    },
  };
  window.__aq = api;

  let overlay = null;
  if (flags.debug) {
    overlay = document.createElement('div');
    overlay.className = 'aq-debug';
    document.body.appendChild(overlay);
  }

  return {
    frame(dtMs) {
      fps.frames++;
      fps.acc += dtMs;
      if (fps.acc >= 500) {
        fps.value = (fps.frames * 1000) / fps.acc;
        fps.frames = 0;
        fps.acc = 0;
        if (overlay) {
          const p = api.perf();
          overlay.textContent = `${p.fps} fps  ${p.frameMs} ms  tier ${p.tier}  dpr ${p.dpr.toFixed(2)}\n${p.sceneCalls} calls  ${(p.sceneTriangles / 1000).toFixed(0)}k tris  total ${p.totalCalls}${p.halfRate ? '  ½rate' : ''}\n${p.worlds} worlds  ${p.geometries} geo  ${p.textures} tex${app.tuned.length ? `\n${app.tuned.map(([k, v]) => `${k} ${v}`).join('  ')}` : ''}`;
        }
      }
    },
  };
}

// A small quad that outputs NaN (left half, sqrt of −1) and +Inf (right half) at runtime.
// (x / x would be folded to 1 by fast-math compilers, so it is not a real NaN test.)
export function addNanTest(scene) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uZero: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform float uZero; varying vec2 vUv; void main() { float nan = sqrt(uZero - 1.0); float inf = 1.0 / uZero; gl_FragColor = vec4(vec3(vUv.x < 0.5 ? nan : inf), 1.0); }',
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 1.2), mat);
  quad.position.set(-1.5, 6, 2);
  scene.add(quad);
}
