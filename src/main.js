// Akvariet — entry point: wires renderer, the three worlds (the coral reef, the open sea and
// the dolphin bay), the fish factory, quality manager, start screen, parents' corner and the
// loop.

import * as THREE from 'three';
import { flags, device, TIERS, WORLD } from './config.js';
import { createCore } from './core/renderer.js';
import { CameraRig } from './core/camera.js';
import { Quality } from './core/quality.js';
import { U, updateEnvironment, setNight, setPalette } from './core/uniforms.js';
import { World } from './world/world.js';
import { Ocean } from './world/ocean.js';
import { Bay } from './bay/bay.js';
import { TUNE, applyTune } from './bay/tuning.js';
import { Caustics } from './world/caustics.js';
import { setTerrain } from './world/sand.js';
import { StartScreen, requestFullscreen } from './ui/start.js';
import { audio } from './audio/engine.js';
import { blockBrowserGestures } from './input.js';
import { installDebug } from './debug.js';
import { registerServiceWorker } from './sw-client.js';
import { addNanTest } from './debug.js';
import { Interaction } from './interact.js';
import { Hud } from './ui/hud.js';
import { loadState, saveSettings, requestPersistence } from './storage.js';
import { backupFile, offerFile, readBackup } from './backup.js';
import { Population, REEF, SEA } from './fish/population.js';
import { testFish } from './fish/testfish.js';
import { Factory } from './factory/factory.js';
import { BubbleWipe } from './ui/transition.js';
import { ParentCorner } from './ui/parent.js';

blockBrowserGestures();
audio.installUnlockListeners();
requestPersistence();

const canvas = document.getElementById('scene');
const core = createCore(canvas);
const rig = new CameraRig(core.camera);
const state = { started: false, updateReady: false };
// view: what is on screen ('aquarium' | 'factory'); busy: a bubble transition is running;
// world: the aquarium we are in; worlds: the aquariums built so far (by kind)
const app = { core, rig, state, audio, afterRender: null, view: 'aquarium', busy: false, holding: false, worlds: {} };

// one light net, shared by both aquariums and the fish factory
const caustics = new Caustics(256);
U.uCaustics.value = caustics.texture;
app.caustics = caustics;

// ---------------------------------------------------------------- settings, fish, buttons

const saved = loadState();
audio.setVolume(saved.settings.volume);
audio.setAmbience(saved.settings.ambience);
audio.setMuted(saved.settings.muted);
if (saved.settings.night) {
  setNight(true, true);
  audio.setNight(true);
}

// Who lives where. An aquarium itself is only built the first time it is needed.
const populations = { reef: new Population(REEF, saved.fish), ocean: new Population(SEA, saved.sea) };
if (flags.fill !== null) {
  // ?fill: painted test fish instead of ours, never saved
  populations.reef = new Population(REEF, testFish(flags.fill));
  populations.ocean = new Population(SEA, testFish(Math.min(flags.fill, SEA.max), { sea: true }));
  populations.reef.ephemeral = true;
  populations.ocean.ephemeral = true;
}
app.populations = populations;

const quality = new Quality({ device, flags, onChange: applyTier });
app.quality = quality;

const interaction = new Interaction(app);
app.interaction = interaction;
const hud = new Hud({
  onFeed: () => interaction.feed(),
  onNight: () => hud.setNight(interaction.toggleNight()),
  onSound: () => hud.setMuted(interaction.toggleSound()),
  onFactory: () => app.openFactory(),
  onPick: (kind) => app.switchWorld(kind),
  // in the dolphin bay a toy under the finger wins over a world bubble: the finger takes it
  onYield: (e) => {
    if (!app.world.play?.wins(e.clientX, e.clientY)) return false;
    interaction.down(e);
    return true;
  },
  canOpen: () => state.started && app.view === 'aquarium' && !app.busy,
  // the world button's bubbles: three rising plops out, a soft puff back in
  onMenu: (what) => {
    if (what === 'open') for (let i = 0; i < 3; i++) audio.play('plop', { note: 5 + i * 2, gain: 0.1 }, i * 0.07);
    else if (what === 'here') audio.play('boing', { gain: 0.1 });
    else audio.play('puff', { gain: 0.08 });
  },
});
hud.setNight(saved.settings.night);
hud.setMuted(saved.settings.muted);
app.hud = hud;

const factory = new Factory(app, { draft: saved.draft });
app.factory = factory;
const wipe = new BubbleWipe();

const parent = new ParentCorner({
  volume: saved.settings.volume,
  ambience: saved.settings.ambience,
  // while the finger drags: hear the new level now and then (a note that rises with it)
  onVolume: (v) => {
    audio.setVolume(v);
    const now = performance.now();
    if (now - (parent.volumeNoteAt ?? 0) > 260) {
      parent.volumeNoteAt = now;
      audio.play('pling', { note: 5 + Math.round(v * 5), gain: 0.07, decay: 0.4 });
    }
  },
  onVolumeDone: (v) => {
    saveSettings({ volume: v });
    audio.play('pling', { note: 5 + Math.round(v * 5), gain: 0.08, decay: 0.6 });
  },
  onAmbience: (v) => audio.setAmbience(v),
  onAmbienceDone: (v) => saveSettings({ ambience: v }),
  // our own fish and big animals swim away, in both aquariums
  onOpen: () => hud.closeMenu(),
  onDelete: () => {
    populations.reef.clearOwn();
    populations.ocean.clearOwn();
    app.worlds.bay?.syncDolphins();
    audio.play('chime', { up: false, gain: 0.07 });
  },
  // a copy of our own fish as a file (with ?fill the saved ones, not the test fish)
  onSaveCopy: () => {
    const fish = populations.reef.ephemeral ? loadState() : { fish: populations.reef.own, sea: populations.ocean.own };
    offerFile(backupFile(fish.fish, fish.sea)).then((how) => {
      if (how !== 'cancelled') parent.feedback(parent.save, true);
    });
  },
  // …and back again: the ones we do not have yet swim home, into their own aquarium
  onLoadCopy: async (file) => {
    const copy = file.size < 20_000_000 && !populations.reef.ephemeral ? readBackup(await file.text()) : null;
    if (!copy || !(copy.fish.length + copy.sea.length)) {
      parent.feedback(parent.load, false);
      audio.play('pling', { note: 4, gain: 0.06, decay: 0.4 });
      return;
    }
    populations.reef.adopt(copy.fish);
    populations.ocean.adopt(copy.sea);
    app.worlds.bay?.syncDolphins();
    parent.feedback(parent.load, true);
    audio.play('chime', { up: true, gain: 0.07 });
  },
});
app.parent = parent;

// ---------------------------------------------------------------- happy little sounds

// A fish sings its little tune — the big animals of the open sea have their own.
function sing(fish, trick, opts = {}, delay = 0) {
  audio.play(fish.animal ? 'animalTune' : 'fishTune', { trick, base: fish.voice, kind: fish.dna.shape, ...opts }, delay);
}
app.sing = sing;

const _p = new THREE.Vector3();

function wire(w) {
  const school = w.school;
  school.onEat = (fish, full) => {
    audio.play('nom');
    w.fx.love(fish.pos, full ? 6 : 2);
    if (full) {
      const trick = fish.trick();
      if (trick === 'spout') w.spout?.(fish);
      sing(fish, trick, {}, 0.25);
    }
  };
  if (w.crab) {
    w.onCrabEat = (p) => {
      audio.play('nom', { gain: 0.12 });
      w.fx.sparkles(p, 5, 0.6);
    };
  }
  w.treasure.onBounce = (item) => audio.play('pling', { note: 7 + item.kind * 2 + Math.floor(Math.random() * 3), gain: 0.05, decay: 0.5 });

  // A new fish from the factory breaks into the picture: splash, bubbles, confetti…
  school.onSplash = (fish) => {
    const p = fish.pos;
    _p.copy(p).project(core.camera);
    core.finalPass.addRipple(_p.x * 0.5 + 0.5, Math.min(_p.y * 0.5 + 0.5, 0.97), time, 1.3);
    w.bubbles.burst(p.x, p.y, p.z, 28, 0.7, 0.06, 0.24);
    w.fx.confetti(p, 34);
    rig.kick.set(0, -0.14, -0.22);
    audio.play('splash', { gain: 0.2, bubbles: 4 });
    audio.play('fanfare', {}, 0.12);
  };
  // …and once it has arrived the others come to say hello (and the crab dances).
  school.onArrive = (fish) => {
    w.fx.love(fish.pos, 8);
    school.curious(fish.pos.clone(), 4, fish);
    w.crab?.celebrate();
    sing(fish, 'jump'); // "hello!"
    setTimeout(() => {
      const near = school.fish.filter((f) => f !== fish && f.state !== 'leave').sort((a, b) => a.pos.distanceTo(fish.pos) - b.pos.distanceTo(fish.pos));
      near.slice(0, 3).forEach((f, i) => {
        w.fx.love(f.pos, 3);
        sing(f, undefined, { short: true }, 0.01 + i * 0.18);
      });
    }, 1300);
  };

  // A fish that has to make room waves goodbye and sings "bye-bye".
  school.onLeave = (fish) => {
    w.fx.love(fish.pos, 2);
    audio.play('goodbye', { base: fish.voice });
  };
}

// Nobody has touched the aquarium for a while (or we just arrived): a fish swims up to the
// glass to say hello.
let visit = null;
let lastVisit = -1e9;
let greeting = false;
function idleVisit(now) {
  if (!state.started || app.view !== 'aquarium' || app.busy) return;
  const school = app.world.school;
  if (!school) return; // (the dolphin bay: its dolphin leaps on its own)
  if (!visit && (greeting || now - interaction.lastInputAt > 14000) && now - lastVisit > 16000) {
    greeting = false;
    lastVisit = now;
    const free = school.fish.filter((f) => f.state === 'wander');
    if (!free.length) return;
    const f = free[Math.floor(Math.random() * free.length)];
    const z = Math.min(2.8, school.zMax - 0.9);
    const b = school.boundsAt(z);
    f.curious(new THREE.Vector3(b.xMin + 3 + Math.random() * (b.xMax - b.xMin - 6), b.yMin + (b.yMax - b.yMin) * 0.45, z));
    f.until = 8;
    visit = f;
  }
  if (visit) {
    const f = visit;
    if (f.state !== 'curious' || !school.fish.includes(f)) {
      visit = null;
    } else if (f.pos.distanceTo(f.target) < 1.3 + f.radius * 0.3) {
      const facingRight = Math.cos(f.yaw) > 0;
      f.setState('gaze', { gazeYaw: facingRight ? -Math.PI / 2 + 0.5 : -Math.PI / 2 - 0.5, gazeFor: 3 });
      f.happy.target = 0.9;
      app.world.fx.love(f.pos, 3);
      sing(f, 'roll', { gain: 0.08 });
      visit = null;
    }
  }
}

// ---------------------------------------------------------------- the three worlds

const KINDS = { reef: World, ocean: Ocean, bay: Bay };
// the bay's physics numbers, with what ?tune changed for this visit (see bay/tuning.js)
app.tune = TUNE;
app.tuned = applyTune(flags.tune);

// Build an aquarium the first time it is needed.
function buildWorld(kind) {
  if (app.worlds[kind]) return app.worlds[kind];
  const w = new KINDS[kind](core, rig, { scene: new THREE.Scene(), caustics, app });
  if (w.school) {
    wire(w);
    if (!w.school.grid) populations[kind].attach(w.school);
  }
  w.applyTier(TIERS[quality.tier]);
  if (flags.nantest) addNanTest(w.scene);
  app.worlds[kind] = w;
  return w;
}

// Show an aquarium: its scene, its sea floor, its water colours and its sounds.
function enterWorld(kind) {
  // (the dolphin bay is seen from the side, and has air above its water line)
  rig.setView(kind === 'bay' ? 'bay' : 'aquarium');
  const w = buildWorld(kind);
  setTerrain(kind);
  setPalette(kind);
  U.uSurfaceY.value = w.surfaceY ?? WORLD.surfaceY;
  U.uAir.value = w.air ? 1 : 0;
  w.enter?.();
  app.world = w;
  app.population = populations[kind] ?? null;
  core.setScene(w.scene, core.camera);
  audio.setScene(kind);
  hud.setWorld(kind);
  return w;
}

const gridAsked = new URLSearchParams(location.search).get('fishgrid') || '';
const seaFirst = flags.ocean || (flags.fishgrid && gridAsked.startsWith('animals')) || (!flags.fishgrid && saved.settings.world === 'ocean');
const bayFirst = !flags.fishgrid && !flags.ocean && (flags.bay || saved.settings.world === 'bay');
const firstWorld = bayFirst ? 'bay' : seaFirst ? 'ocean' : 'reef';
enterWorld(firstWorld);

// The world button's bubbles: straight off to the chosen world behind the bubble curtain, and
// a little dive into the new water. The first visit builds it while the bubbles hold the screen.
app.switchWorld = (kind) => {
  if (!KINDS[kind]) return;
  if (app.view !== 'aquarium' || app.busy || !state.started || kind === app.world.kind) return;
  app.busy = true;
  hud.hide();
  parent.setVisible(false);
  audio.play('whoosh', { up: false, gain: 0.08 });
  audio.play('harp', { from: { reef: 4, ocean: 9, bay: 6 }[kind], count: 7, step: 0.06, gain: 0.05 }, 0.15);
  wipe
    .play(() => {
      const fresh = !app.worlds[kind];
      enterWorld(kind);
      if (flags.fill === null) saveSettings({ world: kind });
      interaction.reset();
      visit = null;
      rig.dive(2.2);
      if (!fresh) return null;
      // new shaders: let them compile while the bubbles hold the screen
      app.holding = true;
      return Promise.race([core.renderer.compileAsync(app.world.scene, core.camera), new Promise((resolve) => setTimeout(resolve, 3000))])
        .catch(() => {})
        .then(() => {
          app.holding = false;
          quality.forgive(2);
        });
    })
    .then(() => {
      app.busy = false;
      audio.play('splash', { gain: 0.12, bubbles: 3 });
      setTimeout(() => {
        hud.show();
        parent.setVisible(true);
        greeting = true; // someone comes to say hello
        lastVisit = -1e9;
      }, 1200);
    });
};

// ---------------------------------------------------------------- aquarium ⇄ fish factory

app.openFactory = () => {
  if (app.view !== 'aquarium' || app.busy || !state.started) return;
  app.busy = true;
  hud.hide();
  parent.setVisible(false);
  audio.play('whoosh', { up: true, gain: 0.08 });
  audio.play('sparkle', { from: 8, count: 6, gain: 0.04 }, 0.2);
  wipe
    .play(() => {
      app.view = 'factory';
      core.setScene(factory.scene, factory.camera);
      core.finalPass.uniforms.uDof.value = 0;
      core.bloom.strength = 0.18; // the fish is big here: keep it crisp
      factory.show(app.world.kind);
    })
    .then(() => {
      app.busy = false;
    });
};

app.closeFactory = ({ release = null } = {}) => {
  if (app.view !== 'factory' || app.busy) return;
  app.busy = true;
  audio.play('whoosh', { up: false, gain: 0.08 });
  wipe
    .play(() => {
      factory.hide();
      app.view = 'aquarium';
      core.setScene(app.world.scene, core.camera);
      core.bloom.strength = 0.5;
      applyTier(quality.tier);
      if (release) {
        if (app.world.kind === 'bay') {
          // a dolphin made in the bay lives in the open sea's list (it swims in quietly
          // there) — and drops into the bay as soon as the bubbles have cleared
          populations.ocean.release(release, 0, 'side');
          app.world.welcome();
        } else {
          app.population.release(release, 0.75);
        }
        factory.reset();
      }
    })
    .then(() => {
      app.busy = false;
      hud.show();
      parent.setVisible(true);
    });
};

// ---------------------------------------------------------------- quality

function applyTier(index) {
  const tier = TIERS[index];
  core.setSize(window.innerWidth, window.innerHeight, quality.dprFor(index));
  core.setBloom(tier.bloom);
  core.finalPass.uniforms.uDof.value = tier.dof && app.view === 'aquarium' ? 1 : 0;
  core.finalPass.uniforms.uTaps.value = Math.max(tier.taps, 8);
  for (const w of Object.values(app.worlds)) w.applyTier(tier);
}

let resizePending = false;
function onResize() {
  if (resizePending) return;
  resizePending = true;
  requestAnimationFrame(() => {
    resizePending = false;
    const w = window.innerWidth;
    const h = window.innerHeight;
    core.setSize(w, h, quality.dprFor(quality.tier));
    rig.frame(w / h);
    factory.onResize();
    quality.settleFor(1);
  });
}
window.addEventListener('resize', onResize);
window.visualViewport?.addEventListener('resize', onResize);
window.addEventListener('orientationchange', onResize);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) quality.settleFor(1.5);
});

// ---------------------------------------------------------------- start

let time = 0;
let fullscreenTries = 0;
let fullscreenAt = -1e9;
const start = new StartScreen({
  // `activation` is true for pointerup/touchend, which iOS accepts for fullscreen. Both fire
  // for one tap, so only one request per tap.
  onGesture(activation) {
    audio.unlock();
    const now = performance.now();
    if (activation && fullscreenTries < 3 && !flags.autostart && now - fullscreenAt > 800) {
      fullscreenAt = now;
      fullscreenTries = requestFullscreen() ? 3 : fullscreenTries + 1;
    }
  },
  onPop() {
    app.start();
  },
});

app.start = () => {
  if (state.started) return;
  state.started = true;
  rig.startDive();
  audio.startAmbience();
  audio.play('pop');
  audio.whenRunning(() => audio.play('theme', {}, 0.3)); // a cosy little waltz for the dive
  setTimeout(
    () => {
      hud.show();
      parent.setVisible(true);
    },
    flags.autostart ? 0 : 2300,
  );
};

// ---------------------------------------------------------------- loop

const debug = installDebug(app);
let last = performance.now();
let skip = false;
let blur = 0.9;

function busyWait(ms) {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    /* simulate a slow device */
  }
}

// ?freeze=N (tests): once started, exactly N fixed steps of 1/60 s — then nothing moves any
// more and the same picture is drawn again and again, so two runs can be compared pixel by
// pixel (the test also seeds Math.random).
let frozenSteps = 0;
function frozenFrame() {
  if (state.started || !flags.autostart) {
    for (; frozenSteps < flags.freeze; frozenSteps++) {
      const dt = 1 / 60;
      time += dt;
      updateEnvironment(time, dt);
      rig.update(time, dt);
      app.world.update(time, dt, core.camera);
      blur += ((state.started ? 0 : 0.9) - blur) * (1 - Math.exp(-dt * 2.2));
    }
    window.__aq.frozen = true;
  }
  const fp = core.finalPass.uniforms;
  fp.uGlobalBlur.value = blur < 0.003 ? 0 : blur;
  fp.uTime.value = time;
  core.renderer.info.reset();
  core.composer.render(0);
  if (app.afterRender) {
    const cb = app.afterRender;
    app.afterRender = null;
    cb();
  }
}

function loop(now) {
  if (flags.freeze !== null) {
    frozenFrame();
    return;
  }
  if (app.holding) {
    last = now; // the bubbles cover the screen while a new aquarium gets ready
    return;
  }
  if (quality.halfRate) {
    skip = !skip;
    if (skip) return;
  }
  const dtMs = now - last;
  last = now;
  const dt = Math.min(dtMs / 1000, 1 / 20);
  time += dt;
  if (flags.simslow) busyWait(flags.simslow);
  quality.frame(dtMs, dt, now);
  debug.frame(dtMs);

  updateEnvironment(time, dt);
  if (app.view === 'factory') {
    caustics.render(core.renderer, time); // the light net still plays on the fish
    factory.update(time, dt);
  } else {
    rig.update(time, dt);
    app.world.update(time, dt, core.camera);
    idleVisit(now);
  }

  // Behind the start bubble the reef is dreamy and soft; it sharpens during the dive.
  blur += ((state.started ? 0 : 0.9) - blur) * (1 - Math.exp(-dt * 2.2));
  const fp = core.finalPass.uniforms;
  fp.uGlobalBlur.value = blur < 0.003 || app.view === 'factory' ? 0 : blur;
  fp.uTime.value = time;

  core.renderer.info.reset();
  core.composer.render(dt);
  if (app.afterRender) {
    const cb = app.afterRender;
    app.afterRender = null;
    cb();
  }
}

async function boot() {
  applyTier(quality.tier);
  rig.frame(window.innerWidth / window.innerHeight);
  if (flags.debugView === 'depth') core.finalPass.uniforms.uDebugDepth.value = 1;
  if (flags.freeze !== null) core.finalPass.uniforms.uDither.value = 0;
  if (flags.night) {
    setNight(true, true);
    audio.setNight(true);
    hud.setNight(true);
  }
  try {
    await Promise.race([
      Promise.all([core.renderer.compileAsync(app.world.scene, core.camera), core.renderer.compileAsync(factory.scene, factory.camera)]),
      new Promise((resolve) => setTimeout(resolve, 4000)),
    ]);
  } catch {
    /* shaders will compile on first use instead */
  }
  last = performance.now();
  core.renderer.setAnimationLoop(loop);
  window.__aq.ready = true;
  start.sceneReady();
  if (flags.autostart) start.pop(null, false);
  registerServiceWorker(app);
}

boot();
