// End-to-end checks in iPad-sized viewports with touch emulation.
// Screenshots land in tests/shots/<project>/ for visual review.

import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';

const SHOTS = 'tests/shots';

function collectErrors(page) {
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('requestfailed', (r) => errors.push(`requestfailed: ${r.url()} ${r.failure()?.errorText ?? ''}`));
  return errors;
}

async function openApp(page, query = '') {
  const errors = collectErrors(page);
  await page.goto(`/${query}`);
  await page.waitForFunction(() => window.__aq && window.__aq.ready === true, null, { timeout: 60_000 });
  return errors;
}

// On the first visit the service worker installs itself and then takes over the page — and a
// worker taking over while the start bubble shows may reload the page on purpose (see
// sw-client.js). Let that be over before a test navigates again, or the two collide.
async function swSettled(page) {
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        const sw = navigator.serviceWorker;
        if (!sw) return resolve();
        setTimeout(resolve, 10_000);
        sw.ready.then(() => (sw.controller ? resolve() : sw.addEventListener('controllerchange', () => resolve(), { once: true })));
      }),
  );
}

async function reloadApp(page) {
  await swSettled(page);
  await page.reload();
  await page.waitForFunction(() => window.__aq && window.__aq.ready === true, null, { timeout: 60_000 });
}

const shot = (page, info, name) => page.screenshot({ path: `${SHOTS}/${info.project.name}/${name}.png` });

test('start screen, bubble pop and dive into the aquarium', async ({ page }, info) => {
  const errors = await openApp(page);
  await page.waitForTimeout(1500);
  await shot(page, info, '01-start');

  const box = await page.locator('#start-bubble').boundingBox();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(() => page.evaluate(() => window.__aq.state.started)).toBe(true);
  await page.waitForTimeout(900);
  await shot(page, info, '02-diving');
  await page.waitForTimeout(3200);
  await shot(page, info, '03-aquarium');

  const stats = await page.evaluate(() => window.__aq.snapshotStats());
  expect(stats.std, 'frame should not be blank').toBeGreaterThan(0.04);
  expect(['running', 'suspended', 'interrupted']).toContain(await page.evaluate(() => window.__aq.audioState()));
  // the little theme waltz plays for the dive (when the browser lets the sound run)
  if ((await page.evaluate(() => window.__aq.audioState())) === 'running') {
    expect(await page.evaluate(() => window.__aq.app.audio.played.theme ?? 0)).toBe(1);
  }
  expect(errors).toEqual([]);
});

test('behaves like an app: no text, no zoom, no scroll', async ({ page }) => {
  const errors = await openApp(page, '?autostart');
  const info = await page.evaluate(() => {
    const cs = getComputedStyle(document.body);
    const se = document.scrollingElement;
    return {
      text: document.body.innerText.trim(),
      viewport: document.querySelector('meta[name=viewport]').content,
      capable: document.querySelector('meta[name=apple-mobile-web-app-capable]')?.content,
      touchAction: cs.touchAction,
      userSelect: cs.webkitUserSelect || cs.userSelect,
      callout: cs.webkitTouchCallout ?? 'none',
      scrollable: se.scrollHeight > innerHeight + 1 || se.scrollWidth > innerWidth + 1,
      manifest: document.querySelector('link[rel=manifest]').href,
      icon: document.querySelector('link[rel=apple-touch-icon]').href,
    };
  });
  expect(info.text).toBe('');
  expect(info.viewport).toContain('user-scalable=no');
  expect(info.viewport).toContain('viewport-fit=cover');
  expect(info.capable).toBe('yes');
  expect(info.touchAction).toBe('none');
  expect(info.userSelect).toBe('none');
  expect(info.scrollable).toBe(false);

  const manifest = await (await page.request.get(info.manifest)).json();
  expect(manifest.icons.length).toBeGreaterThanOrEqual(2);
  const png = await (await page.request.get(info.icon)).body();
  expect(png.readUInt32BE(16)).toBe(180); // PNG width
  expect(png.readUInt32BE(20)).toBe(180); // PNG height
  expect(errors).toEqual([]);
});

test('quality manager starts on tier 2 on an iPad 10 screen', async ({ page }) => {
  await openApp(page, '?autostart');
  const perf = await page.evaluate(() => window.__aq.perf());
  expect(perf.startTier).toBe(2);
  expect(perf.dpr).toBeCloseTo(1.5, 2);
});

test('quality manager steps down on a slow device', async ({ page }) => {
  await openApp(page, '?autostart&simslow=34');
  await expect.poll(() => page.evaluate(() => window.__aq.perf().tier), { timeout: 20_000 }).toBeGreaterThan(2);
});

test('scene stays within the draw-call and triangle budget', async ({ page }, info) => {
  await openApp(page, '?autostart');
  await page.waitForTimeout(4000);
  const perf = await page.evaluate(() => window.__aq.perf());
  console.log(`[${info.project.name}] perf`, JSON.stringify(perf));
  expect(perf.sceneCalls).toBeLessThanOrEqual(90);
  expect(perf.sceneTriangles).toBeLessThanOrEqual(250_000);
});

test('depth buffer survives the bloom pass (debug view)', async ({ page }, info) => {
  const errors = await openApp(page, '?autostart&debug=depth');
  await page.waitForTimeout(3500);
  await shot(page, info, '09-depth');
  const stats = await page.evaluate(() => window.__aq.snapshotStats());
  expect(stats.std).toBeGreaterThan(0.05);
  expect(errors).toEqual([]);
});

test('works offline after the first visit', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', 'Playwright WebKit offline + service worker is unreliable; covered in Chromium');
  await openApp(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect.poll(() => page.evaluate(async () => (await caches.keys()).length), { timeout: 20_000 }).toBeGreaterThan(0);
  await expect
    .poll(() => page.evaluate(async () => {
      const keys = await caches.keys();
      const cache = await caches.open(keys[0]);
      return (await cache.keys()).length;
    }), { timeout: 20_000 })
    .toBeGreaterThan(20);
  await context.setOffline(true);
  await page.reload();
  await page.waitForFunction(() => window.__aq && window.__aq.ready === true, null, { timeout: 60_000 });
  await context.setOffline(false);
});

test('the service worker keeps only the app itself — nothing from tests/ or anywhere else', async ({ page }) => {
  await openApp(page);
  await swSettled(page);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 20_000 });
  // the list it keeps from the start: the page, the icons, src/ and vendor/ — nothing else
  const sw = await page.evaluate(async () => (await fetch('sw.js', { cache: 'no-store' })).text());
  const assets = JSON.parse(sw.match(/const ASSETS = (\[[\s\S]*?\]);/)[1]);
  expect(assets.length).toBeGreaterThan(50);
  expect(assets.filter((a) => !/^\.\/($|index\.html$|manifest\.webmanifest$|icons\/|src\/|vendor\/)/.test(a))).toEqual([]);
  // other files on the site, fetched by the page (and so through the worker), are not kept
  const fetched = await page.evaluate(() => Promise.all(['tests/fixtures/before-sea/storage.json', 'tests/aquarium.spec.mjs', 'package.json'].map(async (url) => (await fetch(url)).status)));
  expect(fetched).toEqual([200, 200, 200]);
  await page.waitForTimeout(800);
  const kept = await page.evaluate(async () => {
    const out = [];
    for (const key of await caches.keys()) for (const request of await (await caches.open(key)).keys()) out.push(new URL(request.url).pathname);
    return out;
  });
  expect(kept.length).toBeGreaterThan(50);
  expect(kept.filter((p) => p.includes('/tests/') || p.endsWith('.json'))).toEqual([]);
  const own = new Set(assets.map((a) => new URL(a, 'http://127.0.0.1:8765/').pathname));
  expect(kept.filter((p) => !own.has(p))).toEqual([]);
});

// ---------------------------------------------------------------- stage 2: fish

test('eight starter fish swim inside the view and keep moving', async ({ page }, info) => {
  const errors = await openApp(page, '?autostart');
  await page.waitForTimeout(3000);
  const size = page.viewportSize();
  let outside = 0;
  let samples = 0;
  let moved = 0;
  let prev = null;
  for (let i = 0; i < 16; i++) {
    const fish = await page.evaluate(() => window.__aq.fish());
    expect(fish.length).toBe(8);
    for (const f of fish) {
      samples++;
      if (f.x < -60 || f.x > size.width + 60 || f.y < -60 || f.y > size.height + 60) outside++;
    }
    if (prev) moved += fish.reduce((s, f, k) => s + Math.hypot(f.x - prev[k].x, f.y - prev[k].y), 0) / fish.length;
    prev = fish;
    await page.waitForTimeout(500);
  }
  expect(outside / samples, 'fish should stay on screen').toBeLessThan(0.02);
  expect(moved / 15, 'fish should be swimming').toBeGreaterThan(5);
  await shot(page, info, '10-fish');
  expect(errors).toEqual([]);
});

test('fish QA grid renders every shape, pattern and eye type', async ({ page }, info) => {
  test.skip(!info.project.name.endsWith('landscape'), 'grid is laid out for landscape');
  const errors = await openApp(page, '?autostart&fishgrid');
  await page.waitForTimeout(2500);
  await shot(page, info, '11-fishgrid-patterns');
  expect(await page.evaluate(() => window.__aq.fish().length)).toBe(16);
  await page.goto('/?autostart&fishgrid=eyes');
  await page.waitForFunction(() => window.__aq && window.__aq.ready === true);
  await page.waitForTimeout(2500);
  await shot(page, info, '12-fishgrid-eyes');
  expect(errors).toEqual([]);
});

test('night: glowing fish and jellyfish', async ({ page }, info) => {
  const errors = await openApp(page, '?autostart&night');
  await page.waitForTimeout(4000);
  await shot(page, info, '13-night');
  const stats = await page.evaluate(() => window.__aq.snapshotStats());
  expect(stats.mean, 'night should be darker than day').toBeLessThan(0.35);
  expect(errors).toEqual([]);
});

test('a NaN or Inf pixel never blacks out the screen', async ({ page }, info) => {
  const errors = await openApp(page, '?autostart&nantest');
  await page.waitForTimeout(3000);
  await shot(page, info, '14-nan-guard');
  const stats = await page.evaluate(() => window.__aq.snapshotStats());
  expect(stats.mean, 'screen must not go black').toBeGreaterThan(0.2);
  expect(stats.std).toBeGreaterThan(0.04);
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------- stage 3: interactions and sound

async function startApp(page, query = '') {
  const errors = await openApp(page, query);
  const box = await page.locator('#start-bubble').boundingBox();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForFunction(() => window.__aq.state.started);
  await page.waitForTimeout(3600); // the dive and the buttons popping in
  return errors;
}

const visibleFish = (page) => page.evaluate(() => window.__aq.fish().filter((f) => f.visible && f.x > 80 && f.x < innerWidth - 80 && f.y > 80 && f.y < innerHeight - 160));

// A screen point in open water: away from every fish, and nothing else there either.
async function emptyWater(page) {
  return page.evaluate(() => {
    const fish = window.__aq.fish();
    for (let y = 120; y < innerHeight * 0.5; y += 30) {
      for (let x = 160; x < innerWidth - 160; x += 30) {
        if (fish.every((f) => Math.hypot(f.x - x, f.y - y) > 170) && window.__aq.whatIsAt(x, y) === 'water') return { x, y };
      }
    }
    return { x: innerWidth / 2, y: 110 };
  });
}

test('buttons are big, icon-only and react', async ({ page }, info) => {
  const errors = await startApp(page);
  for (const id of ['#btn-feed', '#btn-night', '#btn-world']) {
    const b = await page.locator(id).boundingBox();
    expect(b.width).toBeGreaterThanOrEqual(96);
  }
  expect((await page.locator('#btn-sound').boundingBox()).width).toBeGreaterThanOrEqual(56);
  expect(await page.evaluate(() => document.body.innerText.trim())).toBe('');
  const feed = await page.locator('#btn-feed').boundingBox();
  await page.touchscreen.tap(feed.x + feed.width / 2, feed.y + feed.height / 2);
  await expect.poll(() => page.evaluate(() => window.__aq.app.world.food.flakes.length)).toBeGreaterThan(10);
  await expect.poll(() => page.evaluate(() => window.__aq.app.world.food.eaten), { timeout: 15_000 }).toBeGreaterThan(2);
  await shot(page, info, '20-feeding');
  expect(errors).toEqual([]);
});

test('tapping a fish makes it do a happy trick', async ({ page }, info) => {
  const errors = await startApp(page);
  const [f] = await visibleFish(page);
  await page.touchscreen.tap(f.x, f.y);
  expect(await page.evaluate(() => window.__aq.app.interaction.last.type)).toBe('fish');
  await page.waitForTimeout(250);
  await shot(page, info, '21-fish-trick');
  const state = await page.evaluate((id) => window.__aq.fish().find((q) => q.id === id).state, (await page.evaluate(() => window.__aq.app.interaction.last.id)));
  expect(state).toBe('trick');
  // …and sings its little tune (when the browser lets the audio run)
  const audio = await page.evaluate(() => ({ state: window.__aq.app.audio.state, played: window.__aq.app.audio.played }));
  if (audio.state === 'running') expect(audio.played.fishTune ?? 0).toBeGreaterThanOrEqual(1);
  expect(errors).toEqual([]);
});

test('tapping open water: ripple, bubbles and curious fish', async ({ page }, info) => {
  const errors = await startApp(page);
  const spot = await emptyWater(page);
  await page.touchscreen.tap(spot.x, spot.y);
  expect(await page.evaluate(() => window.__aq.app.interaction.last.type)).toBe('water');
  await page.waitForTimeout(300);
  await shot(page, info, '22-water');
  await expect.poll(() => page.evaluate(() => window.__aq.fish().some((f) => f.state === 'curious'))).toBe(true);
  expect(errors).toEqual([]);
});

test('the treasure chest opens and treasure rains down', async ({ page }, info) => {
  const errors = await startApp(page);
  const chest = await page.evaluate(() => {
    const a = window.__aq.app;
    const v = a.world.chest.group.position.clone();
    v.y += 0.9;
    v.project(a.core.camera);
    return { x: (v.x * 0.5 + 0.5) * innerWidth, y: (-v.y * 0.5 + 0.5) * innerHeight };
  });
  await page.touchscreen.tap(chest.x, chest.y);
  expect(await page.evaluate(() => window.__aq.app.interaction.last.type)).toBe('chest');
  await page.waitForTimeout(700);
  await shot(page, info, '23-treasure');
  expect(await page.evaluate(() => window.__aq.app.world.treasure.items.length)).toBeGreaterThan(10);
  expect(errors).toEqual([]);
});

test('the crab dances when tapped', async ({ page }) => {
  const errors = await startApp(page);
  const crab = await page.evaluate(() => {
    const a = window.__aq.app;
    const v = a.world.crab.root.position.clone();
    v.y += 0.45;
    v.project(a.core.camera);
    return { x: (v.x * 0.5 + 0.5) * innerWidth, y: (-v.y * 0.5 + 0.5) * innerHeight };
  });
  await page.touchscreen.tap(crab.x, crab.y);
  expect(await page.evaluate(() => window.__aq.app.interaction.last.type)).toBe('crab');
  expect(await page.evaluate(() => window.__aq.app.world.crab.state)).toBe('dance');
  expect(errors).toEqual([]);
});

test('night and mute are remembered', async ({ page }, info) => {
  const errors = await startApp(page);
  const night = await page.locator('#btn-night').boundingBox();
  await page.touchscreen.tap(night.x + night.width / 2, night.y + night.height / 2);
  const sound = await page.locator('#btn-sound').boundingBox();
  await page.touchscreen.tap(sound.x + sound.width / 2, sound.y + sound.height / 2);
  await page.waitForTimeout(3000);
  await shot(page, info, '24-night-button');
  await reloadApp(page);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.__aq.app.audio.muted)).toBe(true);
  expect(await page.locator('#btn-night').getAttribute('class')).toContain('is-night');
  expect(await page.locator('#btn-sound').getAttribute('class')).toContain('is-muted');
  await page.evaluate(() => localStorage.clear());
  expect(errors).toEqual([]);
});

test('two children can tap two fish at the same time', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'real multitouch needs CDP');
  const errors = await startApp(page);
  const fish = await visibleFish(page);
  const a = fish[0];
  const b = fish.find((f) => Math.hypot(f.x - a.x, f.y - a.y) > 180);
  test.skip(!b, 'no two separate fish on screen');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a.x, y: a.y, id: 1 }, { x: b.x, y: b.y, id: 2 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(100);
  const states = await page.evaluate(([ia, ib]) => window.__aq.fish().filter((f) => f.id === ia || f.id === ib).map((f) => f.state), [a.id, b.id]);
  expect(states.filter((s) => s === 'trick').length).toBe(2);
  expect(errors).toEqual([]);
});

test('a finger gliding through the water leaves a trail that fish follow', async ({ page, browserName }, info) => {
  test.skip(browserName !== 'chromium', 'touch drags need CDP');
  const errors = await startApp(page);
  const spot = await emptyWater(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: spot.x, y: spot.y, id: 1 }] });
  let followed = false;
  for (let i = 1; i <= 30; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: spot.x + Math.sin(i / 4) * 220, y: spot.y + i * 6, id: 1 }] });
    await page.waitForTimeout(60);
    if (!followed) followed = await page.evaluate(() => window.__aq.fish().some((f) => f.state === 'follow'));
  }
  await shot(page, info, '25-trail');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  expect(followed).toBe(true);
  expect(errors).toEqual([]);
});

test('every sound is soft: no loud peaks, little treble, clearly above the ambience', async ({ page }) => {
  await openApp(page, '?autostart');
  const { recipes, ambience, ambienceNight, ambienceSea, ambienceBay } = await page.evaluate(() => window.__aq.app.audio.analyze());
  console.log('ambience', JSON.stringify(ambience), 'night', JSON.stringify(ambienceNight), 'sea', JSON.stringify(ambienceSea), 'bay', JSON.stringify(ambienceBay));
  console.log('sound analysis', JSON.stringify(recipes));
  // the calm bed never pushes the limiter and stays well under every tap; at night the
  // music box lullaby stays gentle too
  expect(ambience.peakDb).toBeLessThanOrEqual(-18);
  expect(ambienceNight.peakDb).toBeLessThanOrEqual(-18);
  expect(ambienceNight.loudest).toBeLessThanOrEqual(ambience.loudest + 4);
  // in the open sea a whale sings far away now and then — just as gentle
  expect(ambienceSea.peakDb).toBeLessThanOrEqual(-18);
  expect(ambienceSea.loudest).toBeLessThanOrEqual(ambience.loudest + 4);
  // in the dolphin bay surf rolls in and a gull calls far away — no louder than that
  expect(ambienceBay.peakDb).toBeLessThanOrEqual(-18);
  expect(ambienceBay.loudest).toBeLessThanOrEqual(ambience.loudest + 4);
  for (const [name, r] of Object.entries(recipes)) {
    expect(r.peakDb, `${name} peak`).toBeLessThanOrEqual(-6);
    expect(r.trebleRatio, `${name} treble`).toBeLessThan(0.12);
    // (the whoosh is only ever an accent under the day/night chime)
    if (name !== 'whoosh') expect(r.loudness - ambience.loudest, `${name} over ambience`).toBeGreaterThanOrEqual(8);
    if (name !== 'whoosh') expect(r.loudness - ambienceNight.loudest, `${name} over night ambience`).toBeGreaterThanOrEqual(5);
    if (name !== 'whoosh') expect(r.loudness - ambienceSea.loudest, `${name} over the sea's ambience`).toBeGreaterThanOrEqual(5);
    if (name !== 'whoosh') expect(r.loudness - ambienceBay.loudest, `${name} over the bay's ambience`).toBeGreaterThanOrEqual(5);
  }
});

test('the dolphin bay has sounds of its own — surf, and the gull calls — and the reef does not', async ({ page }) => {
  const errors = await startApp(page, '?bay');
  expect(await page.evaluate(() => window.__aq.app.audio.scene)).toBe('bay');
  expect(await page.evaluate(() => ({ on: window.__aq.app.audio.baySounds, bay: window.__aq.app.audio.ambience.bay, surf: !!window.__aq.app.audio.ambience.surfGain }))).toEqual({ on: true, bay: true, surf: true });
  // The gull flies by and is tapped: it calls. (Counted only where the sound is running:
  // headless WebKit may keep it waiting.)
  await page.evaluate(() => {
    const w = window.__aq.app.world;
    w.setAuto(false);
    w.launchGull(1);
  });
  await expect.poll(() => page.evaluate(() => window.__aq.sky().gull.x), { timeout: 6000 }).toBeGreaterThan(160);
  const g = await page.evaluate(() => window.__aq.sky().gull);
  await page.touchscreen.tap(g.x, g.y);
  await page.waitForTimeout(300);
  const heard = await page.evaluate(() => {
    const a = window.__aq.app.audio;
    return { running: a.state === 'running', gull: a.played.gull ?? 0, taps: window.__aq.app.world.stats.gullTaps };
  });
  expect(heard.taps).toBe(1);
  if (heard.running) expect(heard.gull, 'the gull calls').toBeGreaterThan(0);
  // off to the reef: no surf there
  await goWorld(page, 'reef');
  expect(await page.evaluate(() => window.__aq.app.audio.ambience.bay)).toBe(false);
  // (one that starts in the reef never even makes the surf's noise)
  const more = await startApp(page, '');
  expect(await page.evaluate(() => ({ bay: window.__aq.app.audio.ambience.bay, surf: !!window.__aq.app.audio.ambience.surfGain }))).toEqual({ bay: false, surf: false });
  expect([...errors, ...more]).toEqual([]);
});

// ---------------------------------------------------------------- stage 4: fish factory, saving, parents' corner

const KEY = 'undervandsspil.v1';

async function centre(page, sel) {
  const bb = await page.locator(sel).first().boundingBox();
  return [bb.x + bb.width / 2, bb.y + bb.height / 2];
}

async function tapEl(page, sel) {
  const bb = await page.locator(sel).first().boundingBox();
  await page.touchscreen.tap(bb.x + bb.width / 2, bb.y + bb.height / 2);
}

async function openFactory(page) {
  await tapEl(page, '#btn-factory');
  await page.waitForFunction(() => window.__aq.app.view === 'factory' && !window.__aq.app.busy);
}

const ownFishDNA = (n, kind = 'design', from = 0) =>
  Array.from({ length: n }, (_, i) => ({ id: `test-${kind}-${from + i}`, born: 1000 + from + i, kind, shape: (from + i) % 4, color: '#3fa9ff', pattern: (from + i) % 4, eyes: (from + i) % 4, glow: true, seed: 5000 + from + i, paint: null, color2: null }));

async function seedFish(page, fish, sea = []) {
  await swSettled(page);
  await page.evaluate(([key, list, seaList]) => localStorage.setItem(key, JSON.stringify({ v: 1, settings: { volume: 0.7 }, fish: list, sea: seaList })), [KEY, fish, sea]);
}

test('fish factory: shape, paint, pattern, eyes, let it go — and it is saved', async ({ page, browserName }, info) => {
  const errors = await startApp(page);
  await openFactory(page);
  expect(await page.evaluate(() => document.body.innerText.trim())).toBe('');
  await shot(page, info, '30-factory-shape');
  await tapEl(page, '.fac-options-0 .fac-opt:nth-child(2)'); // the long fish
  expect(await page.evaluate(() => window.__aq.app.factory.draft.shape)).toBe(1);
  await tapEl(page, '.fac-next');
  await tapEl(page, '.fac-options-1 .fac-blob:nth-child(5)'); // the first colour fills the fish: blue
  expect(await page.evaluate(() => window.__aq.app.factory.draft.color)).toBe('#3fa9ff');
  await tapEl(page, '.fac-options-1 .fac-blob:nth-child(2)'); // then yellow is the brush
  expect(await page.evaluate(() => [window.__aq.app.factory.draft.color, window.__aq.app.factory.draft.brush])).toEqual(['#3fa9ff', '#ffd23f']);
  if (browserName === 'chromium') {
    // finger painting: a real touch drag across the fish (once it has stopped turning)
    await page.waitForFunction(() => Math.abs(window.__aq.app.factory.extraYaw - window.__aq.app.factory.yawGoal) < 0.05);
    const a = await page.evaluate(() => window.__aq.app.factory.ui.freeArea());
    const cx = (a.left + a.right) / 2;
    const cy = (a.top + a.bottom) / 2;
    const cdp = await page.context().newCDPSession(page);
    const strokeStart = Date.now();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx - 140, y: cy, id: 1 }] });
    for (let i = 0; i <= 28; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx - 140 + i * 10, y: cy + Math.sin(i * 0.6) * 18, id: 1 }] });
      await page.waitForTimeout(16);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const strokeMs = Date.now() - strokeStart;
    expect(await page.evaluate(() => window.__aq.app.factory.painter.coverage())).toBeGreaterThan(0.01);
    // painting sings a slow little tune: a few soft notes, never a stream (and no swish)
    const played = await page.evaluate(() => window.__aq.app.audio.played);
    expect(played.paintNote ?? 0).toBeGreaterThanOrEqual(1);
    expect(played.paintNote ?? 0).toBeLessThanOrEqual(Math.floor(strokeMs / 300) + 1);
    expect(played.brush).toBeUndefined();
  }
  await shot(page, info, '31-factory-paint');
  await tapEl(page, '.fac-next');
  await tapEl(page, '.fac-options-2 .fac-opt:nth-child(2)'); // stripes
  await tapEl(page, '.fac-next');
  await tapEl(page, '.fac-options-3 .fac-opt:nth-child(4)'); // googly eyes
  await tapEl(page, '.fac-next');
  await page.waitForTimeout(500);
  await shot(page, info, '32-factory-release');
  await tapEl(page, '.fac-release');
  await page.waitForFunction(() => window.__aq.app.view === 'aquarium' && !window.__aq.app.busy, null, { timeout: 10_000 });
  const own = await page.evaluate(() => window.__aq.app.population.own.map((d) => ({ kind: d.kind, shape: d.shape, pattern: d.pattern, eyes: d.eyes, color: d.color, painted: !!d.paint })));
  expect(own).toHaveLength(1);
  expect(own[0]).toMatchObject({ kind: 'design', shape: 1, pattern: 1, eyes: 3, color: '#3fa9ff' });
  if (browserName === 'chromium') expect(own[0].painted).toBe(true);
  // it dives in and says hello
  await expect.poll(() => page.evaluate(() => window.__aq.fish().find((f) => f.kind === 'design')?.state), { timeout: 8000 }).toMatch(/gaze|wander|curious/);
  await page.waitForTimeout(400);
  await shot(page, info, '33-new-fish');
  expect(await page.evaluate(() => window.__aq.fish().length)).toBe(9);
  // saved: still there after a reload, painting and all
  await reloadApp(page);
  const after = await page.evaluate(() => window.__aq.app.population.own.map((d) => ({ shape: d.shape, painted: !!d.paint })));
  expect(after).toEqual([{ shape: 1, painted: browserName === 'chromium' }]);
  expect(await page.evaluate(() => window.__aq.fish().filter((f) => f.kind === 'design').length)).toBe(1);
  expect(errors).toEqual([]);
});

test('magic wand: a surprise fish in one tap, out with one more', async ({ page }, info) => {
  const errors = await startApp(page);
  await openFactory(page);
  await tapEl(page, '.fac-wand');
  await expect.poll(() => page.evaluate(() => window.__aq.app.factory.step)).toBe(4);
  expect(await page.evaluate(() => window.__aq.app.factory.draft.kind)).toBe('wand');
  await page.waitForTimeout(600);
  await shot(page, info, '34-wand');
  await tapEl(page, '.fac-release');
  await page.waitForFunction(() => window.__aq.app.view === 'aquarium' && !window.__aq.app.busy, null, { timeout: 10_000 });
  expect(await page.evaluate(() => window.__aq.app.population.own.map((d) => d.kind))).toEqual(['wand']);
  // the factory is ready for a new fish
  expect(await page.evaluate(() => window.__aq.app.factory.step)).toBe(0);
  expect(errors).toEqual([]);
});

test('the unfinished fish is remembered', async ({ page }) => {
  const errors = await startApp(page);
  await openFactory(page);
  await tapEl(page, '.fac-options-0 .fac-opt:nth-child(4)'); // puffer
  await tapEl(page, '.fac-next');
  await tapEl(page, '.fac-options-1 .fac-blob:nth-child(3)'); // pink
  await tapEl(page, '.fac-home');
  await page.waitForFunction(() => window.__aq.app.view === 'aquarium' && !window.__aq.app.busy);
  await page.waitForTimeout(700);
  await reloadApp(page);
  const d = await page.evaluate(() => ({ ...window.__aq.app.factory.draft, step: window.__aq.app.factory.step }));
  expect(d).toMatchObject({ shape: 3, color: '#ff5d8f', step: 1 });
  expect(errors).toEqual([]);
});

test('never more than 25 fish: starters make room first, then the oldest wand fish', async ({ page }) => {
  const errors = await openApp(page, '?autostart');
  await seedFish(page, ownFishDNA(17));
  await reloadApp(page);
  expect(await page.evaluate(() => window.__aq.fish().length)).toBe(25);
  // one more: a starter swims out
  await page.evaluate(() => window.__aq.app.population.release({ id: 'new-1', born: Date.now(), kind: 'design', shape: 0, color: '#ff5d8f', pattern: 0, eyes: 0, glow: true, seed: 9, paint: null }));
  const leaving = await page.evaluate(() => window.__aq.fish().filter((f) => f.state === 'leave').map((f) => f.kind));
  expect(leaving).toEqual(['starter']);
  await expect.poll(() => page.evaluate(() => window.__aq.fish().length), { timeout: 20_000 }).toBe(25);

  // full of own fish: the oldest wand fish makes room (and is gone for good)
  await seedFish(page, [...ownFishDNA(2, 'wand', 0), ...ownFishDNA(23, 'design', 2)]);
  await reloadApp(page);
  expect(await page.evaluate(() => window.__aq.fish().filter((f) => f.kind === 'starter').length)).toBe(0);
  await page.evaluate(() => window.__aq.app.population.release({ id: 'new-2', born: Date.now(), kind: 'design', shape: 1, color: '#ff5d8f', pattern: 0, eyes: 0, glow: true, seed: 10, paint: null }));
  expect(await page.evaluate(() => window.__aq.fish().filter((f) => f.state === 'leave').map((f) => f.id))).toEqual(['test-wand-0']);
  await page.evaluate(() => window.__aq.app.population.saving);
  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).fish.map((f) => f.id), KEY);
  expect(stored).toHaveLength(25);
  expect(stored).not.toContain('test-wand-0');
  expect(stored).toContain('new-2');
  expect(errors).toEqual([]);
});

test("parents' corner: opens only after a 3-second press; delete brings the starters back", async ({ page }, info) => {
  const errors = await openApp(page);
  await seedFish(page, ownFishDNA(3));
  await page.reload();
  const more = await startApp(page);
  const gear = await page.locator('.gear').boundingBox();
  const gx = gear.x + gear.width / 2;
  const gy = gear.y + gear.height / 2;
  // a short press does nothing
  await page.mouse.move(gx, gy);
  await page.mouse.down();
  await page.waitForTimeout(900);
  await page.mouse.up();
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => window.__aq.app.parent.isOpen)).toBe(false);
  // three seconds open it
  await page.mouse.down();
  await page.waitForTimeout(3300);
  await page.mouse.up();
  expect(await page.evaluate(() => window.__aq.app.parent.isOpen)).toBe(true);
  expect(await page.evaluate(() => document.body.innerText.trim())).toBe('');
  await shot(page, info, '35-parents');
  // volume: a tap on the slider sets it too (dragging is tested on its own)
  const vol = await page.locator('.p-slider').first().boundingBox();
  await page.mouse.click(vol.x + 26 + (vol.width - 52) * 0.35, vol.y + vol.height / 2);
  expect(await page.evaluate(() => window.__aq.app.audio.volume)).toBeCloseTo(0.35, 1);
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).settings.volume, KEY)).toBeCloseTo(0.35, 1);
  // delete our own fish: ✓
  await page.locator('.p-delete').click();
  await page.locator('.p-yes').click();
  expect(await page.evaluate(() => window.__aq.app.parent.isOpen)).toBe(false);
  expect(await page.evaluate(() => window.__aq.app.population.own.length)).toBe(0);
  await expect.poll(() => page.evaluate(() => window.__aq.fish().filter((f) => f.kind === 'design').length), { timeout: 20_000 }).toBe(0);
  expect(await page.evaluate(() => window.__aq.fish().filter((f) => f.kind === 'starter').length)).toBe(8);
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).fish.length, KEY)).toBe(0);
  expect([...errors, ...more]).toEqual([]);
});

// ---------------------------------------------------------------- stage 6: juice

test('big bubbles can be popped — sometimes with a surprise inside', async ({ page }, info) => {
  const errors = await startApp(page);
  await page.evaluate(() => {
    const bb = window.__aq.app.world.bigBubbles;
    bb.spawn(bb.spots[2]);
  });
  await page.waitForTimeout(1600);
  const [b] = await page.evaluate(() => window.__aq.bubbles());
  expect(b).toBeTruthy();
  await page.touchscreen.tap(b.x, b.y);
  expect(await page.evaluate(() => window.__aq.app.interaction.last.type)).toBe('bubble');
  expect(await page.evaluate(() => window.__aq.app.world.bigBubbles.popped)).toBe(1);
  await page.waitForTimeout(150);
  await shot(page, info, '40-bubble-pop');
  expect(errors).toEqual([]);
});

test('tapping the sand: now and then a starfish peeks out and waves', async ({ page }, info) => {
  const errors = await startApp(page);
  const spot = await page.evaluate(() => {
    for (let y = innerHeight - 190; y > innerHeight * 0.55; y -= 20) {
      for (let x = 300; x < innerWidth - 300; x += 25) if (window.__aq.whatIsAt(x, y) === 'sand') return { x, y };
    }
    return null;
  });
  expect(spot).toBeTruthy();
  await page.touchscreen.tap(spot.x, spot.y);
  await page.waitForTimeout(200);
  await page.touchscreen.tap(spot.x, spot.y);
  expect(await page.evaluate(() => window.__aq.app.world.starfish.busy)).toBe(true);
  await page.waitForTimeout(700);
  await shot(page, info, '41-starfish');
  await expect.poll(() => page.evaluate(() => window.__aq.app.world.starfish.busy), { timeout: 6000 }).toBe(false);
  expect(errors).toEqual([]);
});

test('when nobody touches for a while, a fish comes to the glass to say hello', async ({ page }) => {
  const errors = await startApp(page);
  await page.evaluate(() => {
    window.__aq.app.interaction.lastInputAt = performance.now() - 20000;
  });
  await expect.poll(() => page.evaluate(() => window.__aq.app.world.school.fish.some((f) => f.state === 'curious' && Math.abs(f.target.z - 2.8) < 0.01)), { timeout: 4000 }).toBe(true);
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------- tools for parents and for measuring

test('?fill=25 fills the aquarium with painted test fish — and saves nothing', async ({ page }, info) => {
  const errors = await openApp(page, '?fill=25&autostart');
  await page.waitForTimeout(1500);
  const own = await page.evaluate(() => window.__aq.app.population.own.map((d) => ({ shape: d.shape, pattern: d.pattern, eyes: d.eyes, painted: /^data:image\/jpeg/.test(d.paint || '') })));
  expect(own).toHaveLength(25);
  expect(own.every((f) => f.painted)).toBe(true);
  for (const k of ['shape', 'pattern', 'eyes']) expect(new Set(own.map((f) => f[k])).size).toBe(4);
  expect(await page.evaluate(() => window.__aq.fish().length)).toBe(25);
  const perf = await page.evaluate(() => window.__aq.perf());
  console.log('fill=25 perf', JSON.stringify({ calls: perf.sceneCalls, tris: perf.sceneTriangles, tier: perf.tier }));
  expect(perf.sceneCalls).toBeLessThanOrEqual(90);
  expect(perf.sceneTriangles).toBeLessThanOrEqual(250_000);
  await shot(page, info, '50-fill-25');
  // even a fish from the factory is not written down in this mode
  await page.evaluate(() => window.__aq.app.population.release({ id: 'new-fill', born: Date.now(), kind: 'design', shape: 0, color: '#ff5d8f', pattern: 0, eyes: 0, glow: true, seed: 3, paint: null }));
  await page.evaluate(() => window.__aq.app.population.saving);
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{"fish":[]}').fish.length, KEY)).toBe(0);
  expect(errors).toEqual([]);
});

async function openParents(page) {
  const gear = await page.locator('.gear').boundingBox();
  await page.mouse.move(gear.x + gear.width / 2, gear.y + gear.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(3300);
  await page.mouse.up();
  await page.waitForFunction(() => window.__aq.app.parent.isOpen);
}

test("parents' corner: save a copy of our fish as a file — and load it back", async ({ page }, info) => {
  const errors = await openApp(page);
  const tinyJpeg = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 8;
    const g = c.getContext('2d');
    g.fillStyle = '#ff5d8f';
    g.fillRect(0, 0, 16, 8);
    return c.toDataURL('image/jpeg', 0.8);
  });
  await seedFish(page, ownFishDNA(3).map((f, i) => ({ ...f, paint: i === 0 ? tinyJpeg : null })), seaAnimals(1));
  await page.reload();
  const more = await startApp(page);
  await openParents(page);
  expect(await page.evaluate(() => document.body.innerText.trim())).toBe('');
  await shot(page, info, '51-parents-copies');

  // save a copy: through the iPad's share sheet ("Save to Files") — stubbed here…
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async ({ files }) => {
        window.__shared = { name: files[0].name, type: files[0].type, text: await files[0].text() };
      },
    });
  });
  await page.locator('.p-save').click();
  await page.waitForFunction(() => window.__shared);
  const shared = await page.evaluate(() => window.__shared);
  expect(shared.name).toMatch(/^akvariet-\d{4}-\d{2}-\d{2}\.json$/);
  expect(shared.type).toBe('application/json');
  const copy = JSON.parse(shared.text);
  expect(copy.app).toBe('undervandsspil');
  expect(copy.fish.map((f) => f.id)).toEqual(['test-design-0', 'test-design-1', 'test-design-2']);
  expect(copy.fish[0].paint).toBe(tinyJpeg);
  expect(copy.sea.map((f) => f.id)).toEqual(['sea-design-0']); // the big animals of the open sea come along
  // …or, without a share sheet, as a download
  await page.evaluate(() => Object.defineProperty(navigator, 'canShare', { configurable: true, value: undefined }));
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.p-save').click()]);
  expect(download.suggestedFilename()).toMatch(/^akvariet-.*\.json$/);

  // delete our fish… and load the copy: they swim home again, painting and all
  await page.locator('.p-delete').click();
  await page.locator('.p-yes').click();
  expect(await page.evaluate(() => window.__aq.app.population.own.length)).toBe(0);
  expect(await page.evaluate(() => window.__aq.app.populations.ocean.own.length)).toBe(0);
  await openParents(page);
  await page.setInputFiles('.p-file', { name: 'akvariet.json', mimeType: 'application/json', buffer: Buffer.from(shared.text) });
  await expect.poll(() => page.evaluate(() => window.__aq.app.population.own.length)).toBe(3);
  expect(await page.evaluate(() => window.__aq.app.populations.ocean.own.map((d) => d.id))).toEqual(['sea-design-0']);
  await expect(page.locator('.p-load')).toHaveClass(/p-ok/);
  expect(await page.evaluate(() => window.__aq.app.population.own[0].paint)).toBe(tinyJpeg);
  await page.evaluate(() => window.__aq.app.population.saving);
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).fish.length, KEY)).toBe(3);

  // a file that is not ours is refused kindly (a little shake), and nothing changes
  await page.setInputFiles('.p-file', { name: 'other.json', mimeType: 'application/json', buffer: Buffer.from('{"hello": "world"}') });
  await expect(page.locator('.p-load')).toHaveClass(/p-nope/);
  // a sneaky painting is left out, the rest of the fish is kept
  const sneaky = JSON.stringify({ app: 'undervandsspil', v: 1, fish: [{ ...copy.fish[1], id: 'sneaky-1', paint: 'javascript:alert(1)' }] });
  await page.setInputFiles('.p-file', { name: 'sneaky.json', mimeType: 'application/json', buffer: Buffer.from(sneaky) });
  await expect.poll(() => page.evaluate(() => window.__aq.app.population.own.length)).toBe(4);
  expect(await page.evaluate(() => window.__aq.app.population.own.find((d) => d.id === 'sneaky-1').paint)).toBeNull();
  expect([...errors, ...more]).toEqual([]);
});

test("parents' corner: the sliders follow a dragging finger", async ({ page, browserName }) => {
  const errors = await startApp(page);
  await openParents(page);
  const box = await page.locator('.p-slider').first().boundingBox();
  const y = box.y + box.height / 2;
  const at = (k) => box.x + 26 + (box.width - 52) * k; // the rail inside the slider
  const start = await page.evaluate(() => window.__aq.app.audio.volume);
  const thumbX = at(start);
  if (browserName === 'chromium') {
    // a real touch drag, like a finger on the iPad (the page blocks touchmove scrolling)
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: thumbX, y, id: 1 }] });
    for (let i = 1; i <= 12; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: thumbX + ((at(0.25) - thumbX) * i) / 12, y, id: 1 }] });
      await page.waitForTimeout(16);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await page.mouse.move(thumbX, y);
    await page.mouse.down();
    await page.mouse.move(at(0.25), y, { steps: 12 });
    await page.mouse.up();
  }
  expect(await page.evaluate(() => window.__aq.app.audio.volume)).toBeCloseTo(0.25, 1);
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key)).settings.volume, KEY)).toBeCloseTo(0.25, 1);
  // the sea-sound slider too
  const sea = await page.locator('.p-slider').nth(1).boundingBox();
  await page.mouse.move(sea.x + 26 + (sea.width - 52) * 0.5, sea.y + sea.height / 2);
  await page.mouse.down();
  await page.mouse.move(sea.x + 26 + (sea.width - 52) * 0.9, sea.y + sea.height / 2, { steps: 8 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.__aq.app.audio.ambienceAmount)).toBeCloseTo(0.9, 1);
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------- the open sea

const seaAnimals = (n, kind = 'design', from = 0) =>
  Array.from({ length: n }, (_, i) => ({ id: `sea-${kind}-${from + i}`, born: 2000 + from + i, kind, shape: 4 + ((from + i) % 4), color: '#ff8a3d', pattern: (from + i) % 4, eyes: (from + i) % 4, glow: true, seed: 6000 + from + i, paint: null, color2: null }));

async function hudReady(page) {
  await page.waitForFunction(() => !window.__aq.app.busy && document.getElementById('hud').classList.contains('show'));
  await page.waitForTimeout(400); // the buttons popping in
}

// The world button unfolds three bubbles; a tap on one goes straight to that world.
async function openWorlds(page) {
  await hudReady(page);
  await tapEl(page, '#btn-world');
  await page.waitForFunction(() => document.getElementById('world-menu').classList.contains('open'));
}

async function goWorld(page, kind) {
  await openWorlds(page);
  await tapEl(page, `#world-${kind}`);
  await page.waitForFunction((k) => window.__aq.app.world.kind === k && !window.__aq.app.busy, kind, { timeout: 15_000 });
}

const menuOpen = (page) => page.evaluate(() => window.__aq.app.hud.menuOpen);

test('the world button takes us to the open sea, the dolphin bay and home — and the app remembers where we were', async ({ page }, info) => {
  const errors = await startApp(page);
  expect(await page.evaluate(() => window.__aq.app.world.kind)).toBe('reef');
  await goWorld(page, 'ocean');
  // one of each: a dolphin, a shark, an orca and a whale
  expect((await page.evaluate(() => window.__aq.fish().map((f) => f.shape))).sort()).toEqual([4, 5, 6, 7]);
  expect(await page.evaluate(() => document.body.innerText.trim())).toBe('');
  await hudReady(page);
  await shot(page, info, '60-sea');
  const stats = await page.evaluate(() => window.__aq.snapshotStats());
  expect(stats.std, 'the sea should not be blank').toBeGreaterThan(0.04);
  // remembered: after a reload we are still in the open sea
  await reloadApp(page);
  expect(await page.evaluate(() => window.__aq.app.world.kind)).toBe('ocean');
  const more = await startApp(page);
  // …on to the dolphin bay: a dolphin, a ball, a duck and a buoy
  await goWorld(page, 'bay');
  expect((await page.evaluate(() => window.__aq.things().map((t) => t.type))).sort()).toEqual(['ball', 'buoy', 'dolphin', 'duck', 'ring', 'ring', 'ring']);
  expect(await page.evaluate(() => window.__aq.fish().map((f) => f.shape))).toEqual([4]);
  expect(await page.evaluate(() => document.body.innerText.trim())).toBe('');
  await hudReady(page);
  await shot(page, info, '70-bay');
  expect((await page.evaluate(() => window.__aq.snapshotStats())).std, 'the bay should not be blank').toBeGreaterThan(0.04);
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).settings.world, KEY)).toBe('bay');
  // remembered as well
  await reloadApp(page);
  expect(await page.evaluate(() => window.__aq.app.world.kind)).toBe('bay');
  const last = await startApp(page);
  // …and back home to the reef with its eight fish
  await goWorld(page, 'reef');
  expect(await page.evaluate(() => window.__aq.fish().length)).toBe(8);
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).settings.world, KEY)).toBe('reef');
  expect([...errors, ...more, ...last]).toEqual([]);
});

test('every world can be reached straight from each of the others', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = await startApp(page);
  const kind = () => page.evaluate(() => window.__aq.app.world.kind);
  expect(await kind()).toBe('reef');
  // reef → bay without passing the open sea: the sea has not even been built
  await goWorld(page, 'bay');
  expect(await page.evaluate(() => Object.keys(window.__aq.app.worlds).sort())).toEqual(['bay', 'reef']);
  // …and the other five ways: bay → reef, reef → sea, sea → bay, bay → sea, sea → reef
  for (const to of ['reef', 'ocean', 'bay', 'ocean', 'reef']) {
    const from = await kind();
    await goWorld(page, to);
    expect(await kind(), `${from} → ${to}`).toBe(to);
    expect(await menuOpen(page)).toBe(false);
    expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).settings.world, KEY)).toBe(to);
  }
  expect(errors).toEqual([]);
});

test('the world button unfolds three big bubbles, in the same place in every world', async ({ page }, info) => {
  test.setTimeout(240_000);
  const size = page.viewportSize();
  const boxes = (sels) =>
    page.evaluate(
      (list) =>
        list.map((sel) => {
          const el = document.querySelector(sel);
          if (!el || getComputedStyle(el).display === 'none') return null;
          const r = el.getBoundingClientRect();
          return { sel, x: r.x, y: r.y, w: r.width, h: r.height };
        }),
      sels,
    );
  const PICKS = ['#world-reef', '#world-ocean', '#world-bay'];
  const OTHERS = ['#btn-feed', '#btn-night', '#btn-world', '#btn-factory', '#btn-sound', '.gear'];
  let first = null;
  const errors = [];
  for (const [kind, query] of [['reef', ''], ['ocean', '&ocean'], ['bay', '&bay']]) {
    errors.push(...(await openApp(page, `?autostart${query}`)));
    await hudReady(page);
    await page.waitForTimeout(2500); // the camera's dive
    // folded up: the bubbles are not there, and a finger goes straight through to the water
    const hidden = await page.evaluate(() =>
      [...document.querySelectorAll('.world-pick')].map((el) => {
        const r = el.getBoundingClientRect();
        const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return getComputedStyle(el).visibility === 'hidden' && !el.contains(top);
      }),
    );
    expect(hidden).toEqual([true, true, true]);
    await shot(page, info, `80-worlds-closed-${kind}`);
    await openWorlds(page);
    await shot(page, info, `81-worlds-open-${kind}`);
    const picks = await boxes(PICKS);
    const others = (await boxes(OTHERS)).filter(Boolean);
    expect(others.length).toBe(6);
    for (const p of picks) {
      expect(p.w, `${p.sel} is big`).toBeGreaterThanOrEqual(100);
      expect(p.h).toBeGreaterThanOrEqual(100);
      // inside the picture, clear of Safari's ✕ (top left) and the home bar (bottom)
      expect(p.x).toBeGreaterThanOrEqual(20);
      expect(p.x + p.w).toBeLessThanOrEqual(size.width - 20);
      expect(p.y).toBeGreaterThanOrEqual(150);
      expect(p.y + p.h).toBeLessThanOrEqual(size.height - 130);
      // …and not over any other button, also at the widest moment of the squash (×1.12)
      const grow = p.w * 0.06;
      for (const o of others) {
        const apart = p.x - grow >= o.x + o.w || o.x >= p.x + p.w + grow || p.y >= o.y + o.h || o.y >= p.y + p.h;
        expect(apart, `${p.sel} and ${o.sel} in the ${kind}`).toBe(true);
      }
    }
    // a low row, side by side — far enough apart not to touch in the squash
    for (let i = 1; i < picks.length; i++) {
      expect(picks[i].y).toBe(picks[0].y);
      expect(picks[i].x - (picks[i - 1].x + picks[i - 1].w)).toBeGreaterThanOrEqual(15);
    }
    // each really is on top there for a finger
    const onTop = await page.evaluate(
      (list) => list.map((p) => document.elementFromPoint(p.x + p.w / 2, p.y + p.h / 2)?.closest('.world-pick')?.id),
      picks,
    );
    expect(onTop).toEqual(['world-reef', 'world-ocean', 'world-bay']);
    // where we are is marked, and nothing else
    expect(await page.evaluate(() => [...document.querySelectorAll('.world-pick.here')].map((el) => el.dataset.kind))).toEqual([kind]);
    expect(await page.evaluate(() => document.body.innerText.trim())).toBe('');
    if (!first) first = picks;
    else expect(picks).toEqual(first);
  }
  expect(errors).toEqual([]);
});

test('in the dolphin bay a toy under the finger wins over a world bubble', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await openBay(page);
  // Put a body right under a bubble (its middle on the play plane) and hold it still there.
  const putUnder = (sel, id) =>
    page.evaluate(
      ([sel, id]) => {
        const w = window.__aq.app.world;
        const r = document.querySelector(sel).getBoundingClientRect();
        const p = w.play.toWorld(r.x + r.width / 2, r.y + r.height / 2, w.toys[0].mesh.position.clone());
        for (const item of w.actors()) {
          const b = item.body;
          if (item.id === id) Object.assign(b, { x: p.x, y: p.y, vx: 0, vy: 0, w: 0 });
          else if (Math.hypot(b.x - p.x, b.y - p.y) < 4) Object.assign(b, { x: w.inner.xMax - 2, y: item.swims ? -2 : 0 });
        }
        return { x: p.x, y: p.y, hops: w.stats.hops };
      },
      [sel, id],
    );
  // the ball lies under the reef's bubble: the finger gets the ball, and we stay in the bay
  await openWorlds(page);
  const before = await putUnder('#world-reef', 'ball-0');
  expect(before.y).toBeLessThan(-1.5); // (the row lies deep down in the water)
  await tapEl(page, '#world-reef');
  expect(await menuOpen(page)).toBe(false);
  await page.waitForTimeout(600);
  const after = await page.evaluate(() => ({ kind: window.__aq.app.world.kind, busy: window.__aq.app.busy, last: window.__aq.app.world.play.last, hops: window.__aq.app.world.stats.hops }));
  expect(after).toEqual({ kind: 'bay', busy: false, last: { type: 'ball', id: 'ball-0' }, hops: before.hops + 1 });
  // a dolphin swimming by under a bubble is no reason to stay: the bubble takes us to the sea
  await page.waitForTimeout(1500);
  await openWorlds(page);
  await putUnder('#world-ocean', 'sea-1');
  await tapEl(page, '#world-ocean');
  await page.waitForFunction(() => window.__aq.app.world.kind === 'ocean' && !window.__aq.app.busy, null, { timeout: 15_000 });
  expect(errors).toEqual([]);
});

test('the bubbles fold up again: a tap elsewhere (which still counts), the bubble we are in, or five quiet seconds', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await openApp(page, '?autostart');
  await hudReady(page);
  const size = page.viewportSize();
  // the bubble of the world we are in: nothing happens, they just fold up
  await openWorlds(page);
  await tapEl(page, '#world-reef');
  expect(await menuOpen(page)).toBe(false);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => ({ kind: window.__aq.app.world.kind, busy: window.__aq.app.busy }))).toEqual({ kind: 'reef', busy: false });
  // a toddler's double tap does not open and shut them at once
  await page.touchscreen.tap(...(await centre(page, '#btn-world')));
  await page.touchscreen.tap(...(await centre(page, '#btn-world')));
  expect(await menuOpen(page)).toBe(true);
  await page.waitForFunction(() => document.getElementById('world-menu').classList.contains('open'));
  // feeding still takes one tap, and folds them up
  await tapEl(page, '#btn-feed');
  expect(await menuOpen(page)).toBe(false);
  await expect.poll(() => page.evaluate(() => window.__aq.app.world.food.flakes.length)).toBeGreaterThan(10);
  // a tap in the water (well away from the bubbles) reaches the water as well
  await openWorlds(page);
  const before = await page.evaluate(() => window.__aq.app.interaction.lastInputAt);
  await page.waitForTimeout(50);
  await page.touchscreen.tap(size.width * 0.72, 180);
  expect(await menuOpen(page)).toBe(false);
  expect(await page.evaluate(() => window.__aq.app.interaction.lastInputAt)).toBeGreaterThan(before);
  // left alone, they wait a few seconds and then fold up by themselves
  await openWorlds(page);
  await page.waitForTimeout(2500);
  expect(await menuOpen(page)).toBe(true);
  await page.waitForTimeout(3000);
  expect(await menuOpen(page)).toBe(false);
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => [...document.querySelectorAll('.world-pick')].every((el) => getComputedStyle(el).visibility === 'hidden'))).toBe(true);
  // the fish factory takes one tap too, and the bubbles do not follow us in
  await openWorlds(page);
  await tapEl(page, '#btn-factory');
  expect(await menuOpen(page)).toBe(false);
  await page.waitForFunction(() => window.__aq.app.view === 'factory' && !window.__aq.app.busy, null, { timeout: 15_000 });
  // (and with no world to go to, nothing happens)
  expect(await page.evaluate(() => (window.__aq.app.switchWorld(), window.__aq.app.busy))).toBe(false);
  expect(errors).toEqual([]);
});

test('the four big animals swim about inside the view and keep moving', async ({ page }, info) => {
  const errors = await openApp(page, '?autostart&ocean');
  await page.waitForTimeout(3000);
  const size = page.viewportSize();
  let outside = 0;
  let samples = 0;
  let moved = 0;
  let prev = null;
  for (let i = 0; i < 14; i++) {
    const fish = await page.evaluate(() => window.__aq.fish());
    expect(fish.length).toBe(4);
    for (const f of fish) {
      samples++;
      if (f.x < -80 || f.x > size.width + 80 || f.y < -80 || f.y > size.height + 80) outside++;
    }
    if (prev) moved += fish.reduce((s, f, k) => s + Math.hypot(f.x - prev[k].x, f.y - prev[k].y), 0) / fish.length;
    prev = fish;
    await page.waitForTimeout(500);
  }
  expect(outside / samples, 'the animals should stay on screen').toBeLessThan(0.03);
  expect(moved / 13, 'the animals should be swimming').toBeGreaterThan(4);
  await shot(page, info, '61-sea-animals');
  expect(errors).toEqual([]);
});

test('tapping a big animal: a trick and its own little song — the whale blows bubbles', async ({ page }, info) => {
  const errors = await startApp(page, '?ocean');
  const whale = await page.evaluate(() => {
    const f = window.__aq.app.world.school.fish.find((q) => q.dna.shape === 7);
    f.trickIndex = 0; // its first trick: the fountain
    return f.dna.id;
  });
  await expect.poll(() => page.evaluate((id) => window.__aq.fish().find((f) => f.id === id).state !== 'enter', whale)).toBe(true);
  const at = await page.evaluate((id) => window.__aq.fish().find((f) => f.id === id), whale);
  await page.touchscreen.tap(at.x, at.y);
  expect(await page.evaluate(() => window.__aq.app.interaction.last)).toMatchObject({ type: 'fish', id: whale, trick: 'spout' });
  expect(await page.evaluate(() => window.__aq.app.world.spouts.length)).toBe(1);
  await page.waitForTimeout(450);
  await shot(page, info, '62-whale-spout');
  // every animal does a trick when tapped
  for (const shape of [4, 5, 6]) {
    const f = await page.evaluate((s) => window.__aq.fish().find((q) => q.shape === s && q.visible), shape);
    if (!f) continue;
    await page.touchscreen.tap(f.x, f.y);
    const last = await page.evaluate(() => window.__aq.app.interaction.last);
    if (last.type === 'fish') expect(await page.evaluate((id) => window.__aq.fish().find((q) => q.id === id).state, last.id)).toBe('trick');
  }
  const audio = await page.evaluate(() => ({ state: window.__aq.app.audio.state, played: window.__aq.app.audio.played }));
  if (audio.state === 'running') {
    expect(audio.played.animalTune ?? 0).toBeGreaterThanOrEqual(1);
    expect(audio.played.spout ?? 0).toBe(1);
  }
  expect(errors).toEqual([]);
});

// Tap a moving thing once nothing swims in front of it. `where` (run in the page) returns
// its screen position.
async function tapWhenClear(page, where, type) {
  for (let i = 0; i < 100; i++) {
    const at = await page.evaluate(where);
    if (at && (await page.evaluate(([x, y]) => window.__aq.whatIsAt(x, y), [at.x, at.y])) === type) {
      await page.touchscreen.tap(at.x, at.y);
      // (an animal may have just swum in front of it: then try again)
      if ((await page.evaluate(() => window.__aq.app.interaction.last.type)) === type) return type;
    }
    await page.waitForTimeout(250);
  }
  return null;
}

test('the sunken ship rocks and treasure tumbles out — and the little silver fish scatter', async ({ page }, info) => {
  const errors = await startApp(page, '?ocean');
  await page.evaluate(() => {
    window.__aq.app.world.chaseT = 1e9; // no dolphin dashing through the school just now
  });
  const ship = () => {
    const a = window.__aq.app;
    const v = a.world.ship.hole(a.world.sardines.center.clone());
    v.project(a.core.camera);
    return { x: (v.x * 0.5 + 0.5) * innerWidth, y: (-v.y * 0.5 + 0.5) * innerHeight };
  };
  expect(await tapWhenClear(page, ship, 'ship')).toBe('ship');
  await expect.poll(() => page.evaluate(() => window.__aq.app.world.treasure.items.length)).toBeGreaterThan(10);
  await page.waitForTimeout(500);
  await shot(page, info, '63-ship-treasure');
  const school = () => {
    const a = window.__aq.app;
    const v = a.world.sardines.center.clone().project(a.core.camera);
    return { x: (v.x * 0.5 + 0.5) * innerWidth, y: (-v.y * 0.5 + 0.5) * innerHeight };
  };
  expect(await tapWhenClear(page, school, 'sardines')).toBe('sardines');
  expect(await page.evaluate(() => window.__aq.app.world.sardines.lastScare)).toBeGreaterThan(0);
  await page.waitForTimeout(400);
  await shot(page, info, '64-sardines-scatter');
  expect(errors).toEqual([]);
});

test('in the open sea the fish factory makes big animals — saved in the sea, not the reef', async ({ page }, info) => {
  const errors = await startApp(page, '?ocean');
  await openFactory(page);
  expect(await page.evaluate(() => window.__aq.app.factory.draft.shape)).toBeGreaterThanOrEqual(4);
  await tapEl(page, '.fac-options-0 .fac-opt:nth-child(3)'); // the orca
  expect(await page.evaluate(() => window.__aq.app.factory.draft.shape)).toBe(6);
  await tapEl(page, '.fac-next');
  await tapEl(page, '.fac-options-1 .fac-blob:nth-child(3)'); // pink
  await page.waitForTimeout(500);
  await shot(page, info, '65-factory-orca');
  for (let i = 0; i < 3; i++) await tapEl(page, '.fac-next');
  await tapEl(page, '.fac-release');
  await page.waitForFunction(() => window.__aq.app.view === 'aquarium' && !window.__aq.app.busy, null, { timeout: 10_000 });
  expect(await page.evaluate(() => window.__aq.app.populations.ocean.own.map((d) => ({ shape: d.shape, color: d.color })))).toEqual([{ shape: 6, color: '#ff5d8f' }]);
  expect(await page.evaluate(() => window.__aq.app.populations.reef.own.length)).toBe(0);
  await expect.poll(() => page.evaluate(() => window.__aq.fish().find((f) => f.kind === 'design')?.state), { timeout: 8000 }).toMatch(/gaze|wander|curious/);
  expect(await page.evaluate(() => window.__aq.fish().length)).toBe(5);
  await shot(page, info, '66-new-orca');
  // the wand makes big animals here too
  await openFactory(page);
  await tapEl(page, '.fac-wand');
  await expect.poll(() => page.evaluate(() => window.__aq.app.factory.step)).toBe(4);
  expect(await page.evaluate(() => window.__aq.app.factory.draft.shape)).toBeGreaterThanOrEqual(4);
  await tapEl(page, '.fac-home');
  await page.waitForFunction(() => window.__aq.app.view === 'aquarium' && !window.__aq.app.busy);
  // saved under the sea: after a reload it is still swimming there
  await page.evaluate(() => window.__aq.app.populations.ocean.saving);
  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), KEY);
  expect(stored.sea.map((d) => d.shape)).toEqual([6]);
  expect(stored.fish).toEqual([]);
  await reloadApp(page);
  expect(await page.evaluate(() => window.__aq.fish().filter((f) => f.kind === 'design').map((f) => f.shape))).toEqual([6]);
  expect(errors).toEqual([]);
});

test('never more than 8 big animals: the starters make room first', async ({ page }) => {
  const errors = await openApp(page, '?autostart&ocean');
  await seedFish(page, [], seaAnimals(4));
  await reloadApp(page);
  expect(await page.evaluate(() => window.__aq.fish().length)).toBe(8);
  await page.evaluate(() => window.__aq.app.population.release({ id: 'new-sea-1', born: Date.now(), kind: 'design', shape: 7, color: '#35d07f', pattern: 0, eyes: 0, glow: true, seed: 11, paint: null }));
  expect(await page.evaluate(() => window.__aq.fish().filter((f) => f.state === 'leave').map((f) => f.kind))).toEqual(['starter']);
  await expect.poll(() => page.evaluate(() => window.__aq.fish().length), { timeout: 25_000 }).toBe(8);
  expect(errors).toEqual([]);
});

test('the open sea stays within the budget — also with 8 painted big animals (?fill)', async ({ page }, info) => {
  const errors = await openApp(page, '?autostart&ocean&fill=8');
  await page.waitForTimeout(4000);
  expect(await page.evaluate(() => window.__aq.fish().length)).toBe(8);
  const perf = await page.evaluate(() => window.__aq.perf());
  console.log(`[${info.project.name}] sea fill=8 perf`, JSON.stringify({ calls: perf.sceneCalls, tris: perf.sceneTriangles, tier: perf.tier }));
  expect(perf.sceneCalls).toBeLessThanOrEqual(90);
  expect(perf.sceneTriangles).toBeLessThanOrEqual(250_000);
  await shot(page, info, '67-sea-fill-8');
  expect(errors).toEqual([]);
});

test('the open sea at night: glowing portholes and animals', async ({ page }, info) => {
  const errors = await openApp(page, '?autostart&ocean&night');
  await page.waitForTimeout(4000);
  await shot(page, info, '68-sea-night');
  const stats = await page.evaluate(() => window.__aq.snapshotStats());
  expect(stats.mean, 'night should be darker than day').toBeLessThan(0.35);
  expect(errors).toEqual([]);
});

test('big animals QA grid: every animal, with and without patterns', async ({ page }, info) => {
  test.skip(!info.project.name.endsWith('landscape'), 'grid is laid out for landscape');
  const errors = await openApp(page, '?autostart&fishgrid=animals');
  await page.waitForTimeout(2500);
  expect(await page.evaluate(() => window.__aq.app.world.kind)).toBe('ocean');
  await shot(page, info, '69-animals-grid');
  await page.goto('/?autostart&fishgrid=animals2');
  await page.waitForFunction(() => window.__aq && window.__aq.ready === true);
  await page.waitForTimeout(2500);
  await shot(page, info, '69-animals-grid-patterns');
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------- saved before the open sea came along

// Real files from the version before the open sea (commit 15bed80), made by playing with it as
// a child and a parent would: three fish (finger-painted, from the magic wand, plain), an
// unfinished painted fish left in the factory, night on and the volume turned down.
// storage.json is what that version kept in localStorage, akvariet-2026-10-04.json its
// "save a copy" file.
const BEFORE_SEA = new URL('./fixtures/before-sea/', import.meta.url);
const oldStorage = readFileSync(new URL('storage.json', BEFORE_SEA), 'utf8');
const oldCopyName = 'akvariet-2026-10-04.json';
const oldCopy = readFileSync(new URL(oldCopyName, BEFORE_SEA));

// Does the fish wear its painting: a 512×256 canvas with strokes clearly unlike its base colour?
function wearsPainting(page, id) {
  return page.evaluate((fid) => {
    const fish = window.__aq.app.world.school.fish.find((q) => q.dna.id === fid);
    if (!fish) return false;
    const { canvas, ctx } = fish.paint;
    const base = [1, 3, 5].map((i) => parseInt(fish.dna.color.slice(i, i + 2), 16));
    const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let most = 0;
    for (let i = 0; i < d.length; i += 4 * 61) most = Math.max(most, Math.abs(d[i] - base[0]) + Math.abs(d[i + 1] - base[1]) + Math.abs(d[i + 2] - base[2]));
    return canvas.width === 512 && most > 90;
  }, id);
}

test('fish saved before the open sea came along are all still there — and stay there', async ({ page }) => {
  const old = JSON.parse(oldStorage);
  expect(old.sea).toBeUndefined(); // (really the old format)
  expect(old.settings.world).toBeUndefined();
  const errors = await openApp(page);
  await swSettled(page);
  await page.evaluate(([key, raw]) => localStorage.setItem(key, raw), [KEY, oldStorage]);
  const more = await startApp(page);
  // all three swim in the reef, exactly as they were saved, paintings and all
  expect(await page.evaluate(() => window.__aq.app.world.kind)).toBe('reef');
  expect(await page.evaluate(() => window.__aq.app.populations.reef.own)).toEqual(old.fish);
  expect(await page.evaluate(() => window.__aq.app.populations.ocean.own)).toEqual([]);
  const ids = await page.evaluate(() => window.__aq.fish().map((f) => f.id));
  expect(ids).toHaveLength(8 + old.fish.length);
  for (const f of old.fish) expect(ids).toContain(f.id);
  for (const f of old.fish.filter((d) => d.paint)) await expect.poll(() => wearsPainting(page, f.id)).toBe(true);
  // …the settings too, and the unfinished fish in the factory with its painting
  expect(await page.evaluate(() => ({ night: window.__aq.app.audio.night, volume: window.__aq.app.audio.volume }))).toEqual({ night: true, volume: 0.45 });
  expect(await page.locator('#btn-night').getAttribute('class')).toContain('is-night');
  const draft = await page.evaluate(() => {
    const f = window.__aq.app.factory;
    return { shape: f.draft.shape, color: f.draft.color, brush: f.draft.brush, step: f.step, sea: f.sea };
  });
  expect(draft).toEqual({ shape: old.draft.shape, color: old.draft.color, brush: old.draft.brush, step: old.draft.step, sea: false });
  await expect.poll(() => page.evaluate(() => window.__aq.app.factory.painter.hasStrokes)).toBe(true);
  // off to the open sea: the new version writes its own things next to the old ones and
  // keeps those exactly as they were
  await goWorld(page, 'ocean');
  expect((await page.evaluate(() => window.__aq.fish().map((f) => f.shape))).sort()).toEqual([4, 5, 6, 7]);
  const stored = JSON.parse(await page.evaluate((key) => localStorage.getItem(key), KEY));
  expect(stored.fish).toEqual(old.fish);
  expect(stored.draft).toEqual(old.draft);
  expect(stored.settings).toEqual({ ...old.settings, world: 'ocean' });
  // after a reload (in the sea, where we left off) the reef's fish are still ours
  await reloadApp(page);
  expect(await page.evaluate(() => window.__aq.app.world.kind)).toBe('ocean');
  expect(await page.evaluate(() => window.__aq.app.populations.reef.own)).toEqual(old.fish);
  expect([...errors, ...more]).toEqual([]);
});

test('a copy file saved before the open sea came along can still be loaded — the fish go home to the reef', async ({ page }) => {
  const old = JSON.parse(oldCopy.toString('utf8'));
  expect(old.sea).toBeUndefined(); // (really the old format)
  // loaded out in the open sea: the fish still belong in the reef
  const errors = await startApp(page, '?ocean');
  await openParents(page);
  await page.setInputFiles('.p-file', { name: oldCopyName, mimeType: 'application/json', buffer: oldCopy });
  await expect(page.locator('.p-load')).toHaveClass(/p-ok/);
  expect(await page.evaluate(() => window.__aq.app.populations.reef.own)).toEqual(old.fish);
  expect(await page.evaluate(() => window.__aq.app.populations.ocean.own)).toEqual([]);
  expect(await page.evaluate(() => window.__aq.fish().length)).toBe(4); // the open sea is as it was
  await page.evaluate(() => window.__aq.app.populations.reef.saving);
  expect(JSON.parse(await page.evaluate((key) => localStorage.getItem(key), KEY)).fish).toEqual(old.fish);
  // home to the reef: there they are, paintings and all
  await page.locator('.p-close').click();
  await goWorld(page, 'reef');
  const ids = await page.evaluate(() => window.__aq.fish().map((f) => f.id));
  for (const f of old.fish) expect(ids).toContain(f.id);
  for (const f of old.fish.filter((d) => d.paint)) await expect.poll(() => wearsPainting(page, f.id)).toBe(true);
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------- the dolphin bay

// Open the bay and let everything settle. (Everything that happens by itself — the gull, the
// dolphins' own leaps and their bumping the ball — is switched off, so the tests see only what
// they do themselves.)
async function openBay(page, query = '') {
  const errors = await openApp(page, `?autostart&nosw&bay${query}`);
  await page.evaluate(() => window.__aq.app.world.setAuto(false));
  await page.waitForTimeout(3500);
  return errors;
}

const bayThings = (page) => page.evaluate(() => Object.fromEntries(window.__aq.things().map((t) => [t.id, t])));
const bayStats = (page) => page.evaluate(() => ({ ...window.__aq.app.world.stats, toys: window.__aq.app.world.toys.map((t) => t.id), bad: window.__aq.app.world.physics.bad }));
const touch = (cdp, type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });

// How far anything sticks out of the picture (≤ 0: all inside) and past the cushions.
const bayReach = (page) =>
  page.evaluate(() => {
    const w = window.__aq.app.world;
    let out = -Infinity;
    let cushion = -Infinity;
    for (const item of w.actors()) {
      item.body.place();
      for (const c of item.body.circles) {
        out = Math.max(out, w.view.xMin - (c.wx - c.r), c.wx + c.r - w.view.xMax, c.wy + c.r - w.view.yMax, w.view.yMin - (c.wy - c.r));
        cushion = Math.max(cushion, w.inner.xMin - (c.wx - c.r), c.wx + c.r - w.inner.xMax, c.wy + c.r - w.inner.yMax);
      }
    }
    return { out, cushion };
  });

test('the dolphin bay: the toys float on the water line, the dolphin swims below, all inside the picture', async ({ page }, info) => {
  const errors = await openBay(page);
  await page.waitForTimeout(2500);
  const things = Object.values(await bayThings(page));
  expect(things.map((t) => t.type).sort()).toEqual(['ball', 'buoy', 'dolphin', 'duck', 'ring', 'ring', 'ring']);
  for (const t of things) {
    expect(t.visible, `${t.id} on screen`).toBe(true);
    if (t.type === 'dolphin') {
      expect(t.wy, 'the dolphin is under water').toBeLessThan(-0.5);
      expect(t.sub).toBeGreaterThan(0.9);
    } else {
      // floating: partly in the water, the ball highest (a ring: upright, its middle at the water line)
      if (t.type === 'ring') expect(Math.abs(t.angle), `${t.id} stands upright`).toBeLessThan(0.3);
      if (t.type === 'ring') expect(t.aloft).toBe(false);
      expect(Math.abs(t.wy), `${t.id} at the water line`).toBeLessThan(1);
      expect(t.sub, `${t.id} floats`).toBeGreaterThan(0.12);
      expect(t.sub, `${t.id} floats`).toBeLessThan(0.75);
    }
  }
  const sub = Object.fromEntries(things.map((t) => [t.type, t.sub]));
  expect(sub.ball).toBeLessThan(sub.duck);
  expect(sub.duck).toBeLessThan(sub.buoy);
  const reach = await bayReach(page);
  expect(reach.out, 'inside the picture').toBeLessThanOrEqual(0);
  expect(reach.cushion, 'inside the cushions').toBeLessThanOrEqual(0.05);
  // the water line lies a little above the middle, the sandy floor above the bottom zone
  const lines = await page.evaluate(() => {
    const w = window.__aq.app.world;
    const y = (wy) => (1 - (wy - w.view.yMin) / (w.view.yMax - w.view.yMin)) * innerHeight;
    return { water: y(0) / innerHeight, floor: y(w.floorY) / innerHeight };
  });
  expect(lines.water).toBeGreaterThan(0.4);
  expect(lines.water).toBeLessThan(0.52);
  expect(lines.floor).toBeLessThan(0.9);
  expect(await page.evaluate(() => document.body.innerText.trim())).toBe('');
  expect((await page.evaluate(() => window.__aq.snapshotStats())).std, 'not blank').toBeGreaterThan(0.04);
  // the buttons are all there, the fish factory too (it makes dolphins here)
  await expect(page.locator('#btn-factory')).toBeVisible();
  await expect(page.locator('#btn-feed')).toBeVisible();
  await shot(page, info, '71-bay-at-rest');
  expect(errors).toEqual([]);
});

test('?tune tries other physics numbers for one visit — within limits, and never saved', async ({ page }) => {
  // how long a ball let go 3 units up takes to reach the water
  const fall = async (query) => {
    const errors = await openBay(page, query);
    const t = await page.evaluate(async () => {
      const w = window.__aq.app.world;
      const ball = w.toys[0].body;
      Object.assign(ball, { x: w.inner.xMax - 2.5, y: 3, vx: 0, vy: 0, w: 0 });
      const t0 = w.physics.t;
      while (ball.y > 1 && w.physics.t - t0 < 5) await new Promise(requestAnimationFrame);
      return w.physics.t - t0;
    });
    return { t, errors, tuned: await page.evaluate(() => window.__aq.app.tuned), tune: await page.evaluate(() => ({ ...window.__aq.app.tune })) };
  };
  const usual = await fall('');
  expect(usual.tuned).toEqual([]);
  expect(usual.tune.gravity).toBe(22);
  const light = await fall('&tune=gravity:8,throwScale:1.5');
  expect(light.tuned).toEqual([['gravity', 8], ['throwScale', 1.5]]);
  expect(light.t).toBeGreaterThan(usual.t * 1.3); // √(22/8) ≈ 1.66 times as long
  // nothing of it is kept
  expect(await page.evaluate((key) => localStorage.getItem(key) ?? '', KEY)).not.toContain('gravity');
  // absurd numbers, unknown names and things that are not numbers are left out: the edges
  // can never come closer to the screen's own edges than they are
  const absurd = await fall('&tune=gravity:-5,edgeSide:0,edgeLeast:0.1,maxToys:500,nonsense:3,throwMax:abc,tapMs:,pickMin:60');
  expect(absurd.tuned).toEqual([['pickMin', 60]]);
  expect(absurd.tune).toEqual({ ...usual.tune, pickMin: 60 });
  expect([...usual.errors, ...light.errors, ...absurd.errors]).toEqual([]);
});

test('the dolphin bay at night: moon, stars and the lighthouse', async ({ page }, info) => {
  const errors = await openBay(page, '&night');
  await shot(page, info, '72-bay-night');
  const stats = await page.evaluate(() => window.__aq.snapshotStats());
  expect(stats.std).toBeGreaterThan(0.03);
  expect(stats.mean).toBeLessThan(0.45);
  // …and with little fish in the water and the gull on its way across
  await page.evaluate((list) => {
    const w = window.__aq.app.world;
    list.forEach((dna, i) => w.addFish(-4 + i * 2.6, -1.5, { vy: 0, dna }));
    w.launchGull(-1);
  }, ownFishDNA(4));
  await hangRing(page, 1, -1.5, 2.6); // (and a ring hanging in the night sky)
  await page.waitForTimeout(2600);
  await shot(page, info, '72-bay-night-gull');
  expect(errors).toEqual([]);
});

for (const [name, query] of [['', ''], [' — also on a slow device', '&simslow=25']]) {
  test(`waves: a push runs out along the surface and calms down again${name}`, async ({ page }) => {
    const errors = await openBay(page, query);
    await page.waitForTimeout(2500);
    const run = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const w = window.__aq.app.world.water;
          const far = () => Math.abs(w.sample(w.h, 4.5));
          const rest = w.energy;
          const farRest = far();
          w.disturb(0, 0.8, -8);
          let peak = 0;
          let farPeak = 0;
          const t0 = performance.now();
          const tick = () => {
            peak = Math.max(peak, w.energy);
            farPeak = Math.max(farPeak, far());
            if (performance.now() - t0 < 9000) requestAnimationFrame(tick);
            else resolve({ rest, farRest, peak, farPeak, after: w.energy, finite: Number.isFinite(w.energy) });
          };
          tick();
        }),
    );
    console.log('waves', JSON.stringify(run));
    expect(run.finite).toBe(true);
    expect(run.peak, 'the push made waves').toBeGreaterThan(run.rest + 0.2);
    expect(run.farPeak, 'they reached the water further along').toBeGreaterThan(run.farRest + 0.03);
    expect(run.after, 'and it all calmed down').toBeLessThan(Math.max(run.peak * 0.05, 0.02));
    expect((await bayStats(page)).bad).toBe(0);
    expect(errors).toEqual([]);
  });
}

test('drag the ball up into the air and let go: it flies, falls, splashes and floats again', async ({ page, browserName }, info) => {
  test.skip(browserName !== 'chromium', 'touch drags need CDP');
  const errors = await openBay(page);
  const cdp = await page.context().newCDPSession(page);
  const ball = (await bayThings(page))['ball-0'];
  await touch(cdp, 'touchStart', [{ x: ball.x, y: ball.y, id: 1 }]);
  await page.waitForTimeout(60);
  expect((await bayThings(page))['ball-0'].held).toBe(true);
  for (let i = 1; i <= 8; i++) {
    await touch(cdp, 'touchMove', [{ x: ball.x + i * 12, y: ball.y - i * 30, id: 1 }]);
    await page.waitForTimeout(16);
  }
  const before = await bayStats(page);
  await touch(cdp, 'touchEnd', []);
  let top = -Infinity;
  let low = Infinity;
  for (let i = 0; i < 24; i++) {
    await page.waitForTimeout(80);
    const b = (await bayThings(page))['ball-0'];
    expect(b.held).toBe(false);
    if (b.wy > top) top = b.wy;
    else low = Math.min(low, b.wy);
    if (i === 3) await shot(page, info, '73-bay-throw');
  }
  expect(top, 'it flew up, well above where the finger let go').toBeGreaterThan(ball.wy + 3.4);
  expect(low, 'and came down again into the water').toBeLessThan(0.3);
  expect((await bayStats(page)).splashes, 'with a splash').toBeGreaterThan(before.splashes);
  await page.waitForTimeout(5000);
  const end = (await bayThings(page))['ball-0'];
  expect(Math.abs(end.wy), 'floating again').toBeLessThan(1);
  expect(end.sub).toBeGreaterThan(0.12);
  expect((await bayReach(page)).out).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test('two children can each drag their own thing at the same time', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'real multitouch needs CDP');
  const errors = await openBay(page);
  const cdp = await page.context().newCDPSession(page);
  const t = await bayThings(page);
  const a = t['ball-0'];
  const b = t['buoy-2'];
  await touch(cdp, 'touchStart', [{ x: a.x, y: a.y, id: 1 }, { x: b.x, y: b.y, id: 2 }]);
  for (let i = 1; i <= 10; i++) {
    // one goes up, the other across and up
    await touch(cdp, 'touchMove', [{ x: a.x, y: a.y - i * 18, id: 1 }, { x: b.x - i * 12, y: b.y - i * 14, id: 2 }]);
    await page.waitForTimeout(40);
  }
  await page.waitForTimeout(300);
  const held = await bayThings(page);
  expect(held['ball-0'].held).toBe(true);
  expect(held['buoy-2'].held).toBe(true);
  expect(held['ball-0'].wy, 'the ball follows its finger').toBeGreaterThan(a.wy + 1.4);
  expect(held['buoy-2'].wy, 'the buoy follows its finger').toBeGreaterThan(b.wy + 1.0);
  expect(held['buoy-2'].wx).toBeLessThan(b.wx - 0.9);
  expect(Math.abs(held['ball-0'].x - a.x), 'right under the finger').toBeLessThan(60);
  // one finger lets go (CDP: touchEnd names the finger that lifts), the other still holds
  await touch(cdp, 'touchEnd', [{ x: a.x, y: a.y - 180, id: 1 }]);
  await page.waitForTimeout(200);
  const one = await bayThings(page);
  expect(one['ball-0'].held).toBe(false);
  expect(one['buoy-2'].held).toBe(true);
  await touch(cdp, 'touchEnd', []);
  await page.waitForTimeout(200);
  expect((await bayThings(page))['buoy-2'].held).toBe(false);
  expect(errors).toEqual([]);
});

test('thrown as hard as can be, forty times: nothing ever leaves the picture', async ({ page }) => {
  const errors = await openBay(page);
  const run = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const w = window.__aq.app.world;
        const ph = w.physics;
        let seed = 11;
        const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        let out = -Infinity;
        let cushion = -Infinity;
        let fastest = 0;
        let n = 0;
        let next = 0;
        const t0 = performance.now();
        const tick = () => {
          const now = performance.now() - t0;
          if (now > next && n < 40) {
            next += 220;
            const list = w.actors();
            const item = list[n++ % list.length];
            const a = rnd() * Math.PI * 2;
            ph.release(item.body, Math.cos(a) * 60, Math.sin(a) * 60); // (far more than a finger can do)
            fastest = Math.max(fastest, Math.hypot(item.body.vx, item.body.vy));
            if (item === w.dolphin) item.released();
          }
          for (const item of w.actors()) {
            item.body.place();
            for (const c of item.body.circles) {
              out = Math.max(out, w.view.xMin - (c.wx - c.r), c.wx + c.r - w.view.xMax, c.wy + c.r - w.view.yMax, w.view.yMin - (c.wy - c.r));
              cushion = Math.max(cushion, w.inner.xMin - (c.wx - c.r), c.wx + c.r - w.inner.xMax, c.wy + c.r - w.inner.yMax);
            }
          }
          if (now < 40 * 220 + 3000) requestAnimationFrame(tick);
          else resolve({ out, cushion, fastest, bad: ph.bad, finite: w.actors().every((i) => Number.isFinite(i.body.x + i.body.y + i.body.a)) });
        };
        tick();
      }),
  );
  console.log('hard throws', JSON.stringify(run));
  expect(run.fastest, 'throws are capped').toBeLessThanOrEqual(24.01);
  expect(run.out, 'never outside the picture').toBeLessThanOrEqual(0);
  expect(run.cushion, 'only a little way into the cushions').toBeLessThan(1.15);
  expect(run.bad).toBe(0);
  expect(run.finite).toBe(true);
  // …and afterwards everything comes to rest where it belongs
  await page.waitForTimeout(6000);
  for (const t of Object.values(await bayThings(page))) {
    if (t.type !== 'dolphin') expect(Math.abs(t.wy), `${t.id} floats again`).toBeLessThan(1.2);
  }
  expect(errors).toEqual([]);
});

test('a finger dragged right out to the edge of the screen: the thing stays behind at the cushion', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'touch drags need CDP');
  const errors = await openBay(page);
  const cdp = await page.context().newCDPSession(page);
  const size = page.viewportSize();
  const edges = { right: [size.width - 2, size.height * 0.3], left: [2, size.height * 0.3], top: [size.width * 0.5, 2], bottom: [size.width * 0.5, size.height - 2] };
  for (const [edge, [ex, ey]] of Object.entries(edges)) {
    const duck = (await bayThings(page))['duck-1'];
    await touch(cdp, 'touchStart', [{ x: duck.x, y: duck.y, id: 1 }]);
    for (let i = 1; i <= 12; i++) {
      await touch(cdp, 'touchMove', [{ x: duck.x + ((ex - duck.x) * i) / 12, y: duck.y + ((ey - duck.y) * i) / 12, id: 1 }]);
      await page.waitForTimeout(30);
    }
    await page.waitForTimeout(700);
    const held = (await bayThings(page))['duck-1'];
    const reach = await bayReach(page);
    expect(held.held, `${edge}: still held`).toBe(true);
    expect(reach.cushion, `${edge}: stays at the cushion`).toBeLessThan(0.5);
    // well away from the edge of the glass, where the iPad's own swipes begin
    const gap = { right: size.width - held.x, left: held.x, top: held.y, bottom: size.height - held.y }[edge];
    expect(gap, `${edge}: distance from the edge of the screen`).toBeGreaterThan(Math.min(size.width, size.height) * 0.08);
    await touch(cdp, 'touchEnd', []);
    await page.waitForTimeout(1200);
  }
  expect(errors).toEqual([]);
});

test('the dolphin thrown into the air turns a somersault, dives in nose first and sings', async ({ page, browserName }, info) => {
  test.skip(browserName !== 'chromium', 'touch drags need CDP');
  const errors = await startApp(page, '?nosw&bay');
  await page.evaluate(() => window.__aq.app.world.setAuto(false));
  const cdp = await page.context().newCDPSession(page);
  const d = (await bayThings(page))['sea-1'];
  await touch(cdp, 'touchStart', [{ x: d.x, y: d.y, id: 1 }]);
  // lift it out of the water…
  const up = page.viewportSize().height * 0.3; // well above the water line
  for (let i = 1; i <= 10; i++) {
    await touch(cdp, 'touchMove', [{ x: d.x, y: d.y + ((up - d.y) * i) / 10, id: 1 }]);
    await page.waitForTimeout(40);
  }
  await page.waitForTimeout(300);
  const held = (await bayThings(page))['sea-1'];
  expect(held.held).toBe(true);
  expect(held.wy, 'out of the water, at the finger').toBeGreaterThan(0.3);
  expect(Math.hypot(held.x - d.x, held.y - up), 'at the finger').toBeLessThan(110);
  await shot(page, info, '74-bay-dolphin-held');
  // …and throw it up; count how far it turns in the air
  await page.evaluate(() => {
    const dolphin = window.__aq.app.world.dolphin;
    const run = (window.__flight = { turned: 0, last: null, landing: null, tune: window.__aq.app.audio.played.animalTune ?? 0 });
    const tick = () => {
      const b = dolphin.body;
      if (dolphin.mode === 'air') {
        if (run.last !== null) run.turned += Math.abs(b.a - run.last);
        run.last = b.a;
        // the last moment before it touches the water: which way the nose points, and which
        // way it falls
        const speed = Math.hypot(b.vx, b.vy) || 1;
        if (b.sub < 0.02) run.landing = { nose: Math.sin(b.a), along: (Math.cos(b.a) * b.vx + Math.sin(b.a) * b.vy) / speed, vy: b.vy };
      } else {
        run.last = null;
      }
      requestAnimationFrame(tick);
    };
    tick();
  });
  for (let i = 1; i <= 6; i++) {
    await touch(cdp, 'touchMove', [{ x: d.x + i * 10, y: up - i * 26, id: 1 }]);
    await page.waitForTimeout(16);
  }
  await touch(cdp, 'touchEnd', []);
  await page.waitForTimeout(250);
  await shot(page, info, '75-bay-dolphin-somersault');
  await page.waitForFunction(() => window.__aq.app.world.stats.tricks >= 1, null, { timeout: 6000 });
  const flight = await page.evaluate(() => ({ ...window.__flight, tuneNow: window.__aq.app.audio.played.animalTune ?? 0 }));
  console.log('somersault', JSON.stringify(flight));
  expect(flight.turned, 'a whole turn in the air').toBeGreaterThan(Math.PI * 2 * 0.9);
  expect(flight.landing.vy, 'falling').toBeLessThan(-3);
  expect(flight.landing.nose, 'nose down').toBeLessThan(-0.3);
  expect(flight.landing.along, 'nose first: pointing the way it falls').toBeGreaterThan(0.85);
  expect(flight.tuneNow, 'and its own song').toBeGreaterThan(flight.tune);
  expect((await bayStats(page)).splashes).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('a tap on the dolphin: it hops out of the water', async ({ page }) => {
  const errors = await openBay(page);
  const d = (await bayThings(page))['sea-1'];
  await page.touchscreen.tap(d.x, d.y);
  let top = -Infinity;
  for (let i = 0; i < 14; i++) {
    await page.waitForTimeout(90);
    top = Math.max(top, (await bayThings(page))['sea-1'].wy);
  }
  expect((await bayStats(page)).hops).toBe(1);
  expect(top, 'up out of the water').toBeGreaterThan(0.2);
  expect(top).toBeGreaterThan(d.wy + 1.5);
  // a tap on the open water makes rings; under it bubbles, in the sky a sparkle
  expect(await page.evaluate(() => [window.__aq.whatIsAt(40, 8), window.__aq.whatIsAt(40, innerHeight * 0.62)])).toEqual(['sky', 'water']);
  expect(errors).toEqual([]);
});

test('the feed button drops new toys from the sky — and when the bay is full, a big wave washes the oldest away', async ({ page }, info) => {
  const errors = await openBay(page);
  expect((await bayStats(page)).toys).toEqual(['ball-0', 'duck-1', 'buoy-2']);
  for (let i = 0; i < 5; i++) {
    await tapEl(page, '#btn-feed');
    await page.waitForTimeout(650);
  }
  let stats = await bayStats(page);
  expect(stats.toys.length, 'the bay is full').toBe(8);
  expect(stats.dropped).toBe(5);
  expect(stats.washes).toBe(0);
  await page.waitForTimeout(1500);
  expect((await bayReach(page)).out, 'all inside the picture').toBeLessThanOrEqual(0);
  // one more: the wave comes, takes the three oldest, and then the new toy drops
  await tapEl(page, '#btn-feed');
  expect((await bayStats(page)).washes).toBe(1);
  await page.waitForTimeout(1600);
  await shot(page, info, '76-bay-wash');
  await page.waitForFunction(() => !window.__aq.app.world.washing, null, { timeout: 15_000 });
  stats = await bayStats(page);
  expect(stats.washed).toBe(3);
  expect(stats.toys.length).toBe(6);
  for (const id of ['ball-0', 'duck-1', 'buoy-2']) expect(stats.toys).not.toContain(id);
  expect(stats.dropped).toBe(6);
  // the dolphin stays, of course
  expect((await bayThings(page))['sea-1'].visible).toBe(true);
  await page.waitForTimeout(2500);
  expect((await bayReach(page)).out).toBeLessThanOrEqual(0);
  expect(stats.bad).toBe(0);
  expect(await page.evaluate(() => document.body.innerText.trim())).toBe('');
  expect(errors).toEqual([]);
});

test('the big wave never takes a toy that a finger is holding', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'holding needs CDP touches');
  const errors = await openBay(page);
  const cdp = await page.context().newCDPSession(page);
  for (let i = 0; i < 5; i++) {
    await page.evaluate(() => window.__aq.app.world.feed());
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(2500);
  // a finger holds the oldest toy of all, up in the air
  const ball = (await bayThings(page))['ball-0'];
  const hold = { x: ball.x, y: ball.y - 170, id: 1 };
  await touch(cdp, 'touchStart', [{ x: ball.x, y: ball.y, id: 1 }]);
  await touch(cdp, 'touchMove', [{ ...hold, y: ball.y - 80 }]);
  await touch(cdp, 'touchMove', [hold]);
  await page.waitForTimeout(400);
  expect((await bayThings(page))['ball-0'].held).toBe(true);
  // the wave is called: it picks the oldest three of those nobody holds
  const picked = await page.evaluate(() => {
    const w = window.__aq.app.world;
    w.feed();
    return w.washing.victims.map((t) => t.id);
  });
  expect(picked).toEqual(['duck-1', 'buoy-2', 'ball-3']);
  // …and a second finger grabs one of the chosen while the wave is on its way: it stays too
  const duck = (await bayThings(page))['duck-1'];
  await touch(cdp, 'touchStart', [hold, { x: duck.x, y: duck.y, id: 2 }]);
  await page.waitForTimeout(200);
  expect((await bayThings(page))['duck-1'].held).toBe(true);
  expect(await page.evaluate(() => window.__aq.app.world.washing.victims.map((t) => t.id))).toEqual(['buoy-2', 'ball-3']);
  await page.waitForFunction(() => !window.__aq.app.world.washing, null, { timeout: 15_000 });
  const stats = await bayStats(page);
  expect(stats.toys).toContain('ball-0');
  expect(stats.toys).toContain('duck-1');
  expect(stats.toys).not.toContain('buoy-2');
  expect(stats.toys).not.toContain('ball-3');
  expect(stats.washed).toBe(2);
  expect(stats.toys.length, 'eight, less the two washed away, plus the new one').toBe(7);
  const held = await bayThings(page);
  expect(held['ball-0'].held).toBe(true);
  expect(held['duck-1'].held).toBe(true);
  await touch(cdp, 'touchEnd', []);
  // with every toy held there is no wave at all (and no new toy): never more than eight
  await page.evaluate(() => {
    const w = window.__aq.app.world;
    while (w.toys.length < 8) w.drop();
    w.toys.forEach((t, i) => w.physics.grab(t.body, 100 + i, t.body.x, t.body.y));
  });
  expect(await page.evaluate(() => window.__aq.app.world.feed())).toBe(false);
  expect(await page.evaluate(() => ({ washing: !!window.__aq.app.world.washing, toys: window.__aq.app.world.toys.length }))).toEqual({ washing: false, toys: 8 });
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------- the dolphin bay, stage 2

const ownDolphins = (n, from = 0) =>
  Array.from({ length: n }, (_, i) => ({ id: `own-dolphin-${from + i}`, born: 3000 + from + i, kind: (from + i) % 2 ? 'wand' : 'design', shape: 4, color: ['#ff5d8f', '#35d07f', '#ffd23f', '#9b6bff'][(from + i) % 4], pattern: (from + i) % 4, eyes: (from + i) % 4, glow: true, seed: 7000 + from + i, paint: null, color2: null }));

// Who is in the bay right now.
const bayWho = (page) =>
  page.evaluate(() => {
    const w = window.__aq.app.world;
    return { dolphins: w.dolphins.map((d) => d.id), fishes: w.fishes.map((f) => f.id), leavers: w.leavers.length, toys: w.toys.map((t) => t.id), washing: !!w.washing, bad: w.physics.bad, ...w.stats };
  });

// The bay with these own animals in the open sea (and nothing happening by itself).
async function openBayWith(page, sea, query = '') {
  const errors = await openApp(page, `?autostart&nosw&bay${query}`);
  await seedFish(page, [], sea);
  await reloadApp(page);
  await page.evaluate(() => window.__aq.app.world.setAuto(false));
  await page.waitForTimeout(3500);
  return errors;
}

test("the children's own dolphins from the open sea play in the bay: the newest three", async ({ page }, info) => {
  test.setTimeout(180_000);
  // four dolphins of our own (and two other animals): the three newest are here
  const errors = await openBayWith(page, [...ownDolphins(4), ...seaAnimals(2)]);
  expect((await bayWho(page)).dolphins).toEqual(['own-dolphin-3', 'own-dolphin-2', 'own-dolphin-1']);
  expect(await page.evaluate(() => window.__aq.fish().map((f) => f.shape))).toEqual([4, 4, 4]);
  const things = (await page.evaluate(() => window.__aq.things())).filter((t) => t.type === 'dolphin');
  const inner = await page.evaluate(() => ({ ...window.__aq.app.world.inner }));
  for (const d of things) {
    expect(d.sub, `${d.id} is under water`).toBeGreaterThan(0.9);
    expect(d.wx).toBeGreaterThan(inner.xMin);
    expect(d.wx).toBeLessThan(inner.xMax);
    expect(d.visible).toBe(true);
  }
  // each in a lane of its own (a hair apart on the screen, so they never flicker together)
  expect(new Set(await page.evaluate(() => window.__aq.app.world.dolphins.map((d) => d.z))).size).toBe(3);
  await shot(page, info, '72-bay-three-dolphins');
  // every one of them hops at a tap (the second and third are dolphins like the first)
  for (const id of ['own-dolphin-2', 'own-dolphin-1']) {
    const before = (await bayWho(page)).hops;
    const d = (await bayThings(page))[id];
    await page.touchscreen.tap(d.x, d.y);
    await page.waitForTimeout(300);
    const who = await bayWho(page);
    expect(who.hops, `${id} hops`).toBe(before + 1);
    expect(await page.evaluate(() => window.__aq.app.world.play.last.type)).toBe('dolphin');
  }
  // …and they all move about (none stands still for want of a will of its own)
  // (the way it has gone, not where it ends up: one that has just hopped lands, turns round
  // and may be back where it was)
  const way = await page.evaluate(async () => {
    const ds = window.__aq.app.world.dolphins;
    const gone = ds.map(() => 0);
    let last = ds.map((d) => [d.body.x, d.body.y]);
    const t0 = performance.now();
    while (performance.now() - t0 < 2500) {
      await new Promise((r) => requestAnimationFrame(r));
      ds.forEach((d, i) => {
        gone[i] += Math.hypot(d.body.x - last[i][0], d.body.y - last[i][1]);
        last[i] = [d.body.x, d.body.y];
      });
    }
    return gone;
  });
  for (let i = 0; i < 3; i++) expect(way[i], `dolphin ${i} swims`).toBeGreaterThan(0.5);
  // newcomers keep the switch: no leaps by themselves in the tests
  expect(await page.evaluate(() => window.__aq.app.world.dolphins.map((d) => d.ownLeaps))).toEqual([false, false, false]);

  // one of our own: it, and the sea's own dolphin to keep it company
  const more = await openBayWith(page, ownDolphins(1));
  expect((await bayWho(page)).dolphins).toEqual(['own-dolphin-0', 'sea-1']);
  // the parents delete our own animals: the sea's own dolphin plays alone again
  await openParents(page);
  await page.locator('.p-delete').click();
  await page.locator('.p-yes').click();
  await page.waitForTimeout(500);
  const who = await bayWho(page);
  expect(who.dolphins).toEqual(['sea-1']);
  expect(await page.evaluate(() => window.__aq.things().filter((t) => t.type === 'dolphin').length)).toBe(1);
  expect(who.bad).toBe(0);
  expect([...errors, ...more]).toEqual([]);
});

test('throw and catch: a ball coming down by a dolphin is bumped up again with its nose — three times, then it lands', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = await openBay(page);
  // Let a thing fall from high up, close to the dolphin (with the dolphins' own will on, but
  // no leaps of their own and no gull just now).
  const letFall = (id) =>
    page.evaluate((id) => {
      const w = window.__aq.app.world;
      w.setAuto(true);
      w.gull.wait = 1e9;
      for (const d of w.dolphins) d.nextLeap = 1e9;
      const b = w.toys.find((t) => t.id === id).body;
      const x = Math.min(Math.max(w.dolphin.body.x + 1.2, w.inner.xMin + 1.5), w.inner.xMax - 1.5);
      Object.assign(b, { x, y: 4, vx: 0, vy: 0, w: 0 });
    }, id);
  const ball = () => page.evaluate(() => ({ ...window.__aq.things().find((t) => t.id === 'ball-0'), rally: window.__aq.app.world.toys[0].rally }));
  await letFall('ball-0');
  // the first bump: up it goes again, well above the water
  await page.waitForFunction(() => window.__aq.app.world.stats.bumps === 1, null, { timeout: 5000, polling: 'raf' });
  await page.waitForTimeout(90);
  await shot(page, info, '73-bay-catch');
  let top = 0;
  for (let i = 0; i < 12; i++) {
    top = Math.max(top, (await ball()).wy);
    await page.waitForTimeout(60);
  }
  expect(top, 'the ball flies up again').toBeGreaterThan(2.5);
  // nobody takes it: after three bumps the dolphin lets it land
  await expect.poll(async () => (await bayWho(page)).bumps, { timeout: 8000 }).toBe(3);
  await page.waitForTimeout(4500);
  expect((await bayWho(page)).bumps).toBe(3);
  const resting = await ball();
  expect(resting.sub, 'the ball floats again').toBeGreaterThan(0.15);
  expect(resting.rally).toBe(3);
  // the duck is not a ball: it just splashes
  await letFall('duck-1');
  await page.waitForTimeout(3000);
  expect((await bayWho(page)).bumps).toBe(3);
  // a child takes the ball again: the game starts anew
  await page.evaluate(() => {
    const w = window.__aq.app.world;
    w.onGrab(w.toys[0]);
  });
  expect((await ball()).rally).toBe(0);
  await letFall('ball-0');
  await expect.poll(async () => (await bayWho(page)).bumps, { timeout: 5000 }).toBeGreaterThanOrEqual(4);
  const who = await bayWho(page);
  expect(who.bad).toBe(0);
  expect(errors).toEqual([]);
});

// A cloud that is properly on the screen right now.
const cloudNow = (page, i = null) =>
  page.evaluate((i) => {
    const list = window.__aq.sky().clouds.filter((c) => c.x > 90 && c.x < innerWidth - 90 && c.y > 70);
    return i === null ? (list[0] ?? null) : (list.find((c) => c.i === i) ?? null);
  }, i);

test('a tap on a cloud shakes out a toy or a little fish, right under the cloud — fish only once the bay is full of toys', async ({ page }, info) => {
  test.setTimeout(180_000);
  const errors = await openBay(page);
  let cloud = await cloudNow(page);
  expect(cloud, 'a cloud is on the screen').toBeTruthy();
  expect(await page.evaluate(([x, y]) => window.__aq.whatIsAt(x, y), [cloud.x, cloud.y])).toBe('cloud');
  // the first tap: a toy drops out of it
  await page.touchscreen.tap(cloud.x, cloud.y);
  await page.waitForTimeout(150);
  let who = await bayWho(page);
  expect({ taps: who.cloudTaps, gifts: who.gifts, toys: who.toys.length, fish: who.fishes.length }).toEqual({ taps: 1, gifts: 1, toys: 4, fish: 0 });
  expect(await page.evaluate(() => window.__aq.app.world.play.last.type)).toBe('cloud');
  const toy = (await bayThings(page))[who.toys[3]];
  expect(Math.abs(toy.x - cloud.x), 'it comes out of the cloud').toBeLessThan(120);
  expect(toy.y).toBeGreaterThan(cloud.y - 20);
  await shot(page, info, '74-bay-cloud');
  // the next: a little fish — a real reef fish
  await page.waitForTimeout(600);
  cloud = await cloudNow(page, cloud.i);
  await page.touchscreen.tap(cloud.x, cloud.y);
  await page.waitForTimeout(150);
  who = await bayWho(page);
  expect({ gifts: who.gifts, toys: who.toys.length, fish: who.fishes.length }).toEqual({ gifts: 2, toys: 4, fish: 1 });
  expect((await page.evaluate(() => window.__aq.fish().map((f) => f.shape))).filter((sh) => sh < 4).length).toBe(1);
  // hammering away at it: no faster than one thing per tap-and-a-bit — the rest is rain
  await page.touchscreen.tap(cloud.x, cloud.y);
  await page.waitForTimeout(60);
  who = await bayWho(page);
  expect({ taps: who.cloudTaps, gifts: who.gifts, drizzles: who.drizzles }).toEqual({ taps: 3, gifts: 2, drizzles: 1 });
  // on and on: toys until there are eight, after that only fish — never more than six, the
  // oldest swims out — and never the big wave
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(650);
    cloud = (await cloudNow(page, cloud.i)) ?? (await cloudNow(page));
    await page.touchscreen.tap(cloud.x, cloud.y);
  }
  await page.waitForTimeout(400);
  who = await bayWho(page);
  expect(who.toys.length).toBe(8);
  expect(who.fishes.length).toBeLessThanOrEqual(6);
  expect(who.fishOut).toBeGreaterThan(0);
  expect(who.washes).toBe(0);
  expect(who.washing).toBe(false);
  // they all end up swimming under water, inside the cushions, and whoever left is gone
  await expect.poll(async () => (await bayWho(page)).leavers, { timeout: 15_000 }).toBe(0);
  await page.waitForTimeout(2500);
  const fish = (await page.evaluate(() => window.__aq.things())).filter((t) => t.type === 'fish');
  const inner = await page.evaluate(() => ({ ...window.__aq.app.world.inner }));
  expect(fish.length).toBe((await bayWho(page)).fishes.length);
  for (const f of fish) {
    expect(f.sub, `${f.id} swims under water`).toBeGreaterThan(0.9);
    expect(f.wx).toBeGreaterThan(inner.xMin - 0.3);
    expect(f.wx).toBeLessThan(inner.xMax + 0.3);
  }
  expect((await bayWho(page)).bad).toBe(0);
  await shot(page, info, '75-bay-fish');
  expect(errors).toEqual([]);
});

test('little fish: one in a hand is never sent away, thrown about they stay in the picture, and nothing piles up in memory', async ({ page, browserName }, info) => {
  test.skip(browserName !== 'chromium', 'touch drags need CDP');
  test.setTimeout(180_000);
  const errors = await openBay(page);
  const cdp = await page.context().newCDPSession(page);
  // six fish (of all four shapes), and a finger takes the oldest
  await page.evaluate((list) => {
    const w = window.__aq.app.world;
    for (let i = 0; i < 6; i++) w.addFish(-5 + i * 2, -2, { vy: 0, dna: list[i] });
  }, ownFishDNA(6));
  expect(new Set(await page.evaluate(() => window.__aq.app.world.fishes.map((f) => f.fish.dna.shape))).size).toBe(4);
  await page.waitForTimeout(2500);
  const first = (await bayWho(page)).fishes[0];
  const at = (await bayThings(page))[first];
  await touch(cdp, 'touchStart', [{ x: at.x, y: at.y, id: 1 }]);
  await touch(cdp, 'touchMove', [{ x: at.x + 30, y: at.y - 60, id: 1 }]);
  await page.waitForTimeout(200);
  expect((await bayThings(page))[first].held).toBe(true);
  const settled = await page.evaluate(() => window.__aq.perf());
  // more fish arrive: the oldest that is NOT held swims out each time; the held one stays
  const second = (await bayWho(page)).fishes[1];
  await page.evaluate(() => {
    const w = window.__aq.app.world;
    w.addFish(0, 2);
    w.addFish(2, 2);
  });
  let who = await bayWho(page);
  expect(who.fishes).toContain(first);
  expect(who.fishes).not.toContain(second);
  expect(who.fishes.length).toBe(6);
  expect(who.fishOut).toBe(2);
  expect((await bayThings(page))[first].held).toBe(true);
  await touch(cdp, 'touchEnd', []);
  // thrown as hard as can be, twenty times: nothing leaves the picture, no bad numbers
  let worst = -Infinity;
  for (let i = 0; i < 20; i++) {
    await page.evaluate((i) => {
      const w = window.__aq.app.world;
      const f = w.fishes[i % w.fishes.length];
      const a = i * 2.4;
      w.physics.release(f.body, Math.cos(a) * 40, Math.abs(Math.sin(a)) * 40 + 5);
    }, i);
    await page.waitForTimeout(350);
    worst = Math.max(worst, (await bayReach(page)).out);
  }
  expect(worst, 'nothing sticks out of the picture').toBeLessThanOrEqual(0.2);
  // thirty more come and go: when the leavers are gone, nothing more is kept than before
  for (let i = 0; i < 30; i++) {
    await page.evaluate(() => window.__aq.app.world.addFish((Math.random() - 0.5) * 8, 2));
    await page.waitForTimeout(120);
  }
  await expect.poll(async () => (await bayWho(page)).leavers, { timeout: 25_000 }).toBe(0);
  await page.waitForTimeout(500);
  const after = await page.evaluate(() => window.__aq.perf());
  who = await bayWho(page);
  console.log(`[${info.project.name}] fish memory`, JSON.stringify({ before: [settled.geometries, settled.textures, settled.programs], after: [after.geometries, after.textures, after.programs] }));
  expect(who.fishes.length).toBe(6);
  expect(after.geometries).toBeLessThanOrEqual(settled.geometries);
  expect(after.textures).toBeLessThanOrEqual(settled.textures);
  expect(after.programs).toBeLessThanOrEqual(settled.programs);
  expect(who.bad).toBe(0);
  expect(errors).toEqual([]);
});

test('the gull flies across the sky and drops what it carries over the water — at once when it is tapped', async ({ page }, info) => {
  test.setTimeout(180_000);
  const errors = await openBay(page);
  const size = page.viewportSize();
  const gull = () => page.evaluate(() => window.__aq.sky().gull);
  const calm = await bayPerf(page);
  expect((await gull()).flying).toBe(false);
  // off it goes, with a toy in its beak
  expect(await page.evaluate(() => window.__aq.app.world.launchGull(1))).toBe(true);
  let g = await gull();
  expect(g.flying).toBe(true);
  expect(g.cargo).toBe('toy');
  // it comes into the picture in the sky: under the top zone, above the water
  await expect.poll(async () => (await gull()).x, { timeout: 6000 }).toBeGreaterThan(size.width * 0.15);
  g = await gull();
  expect(g.y).toBeGreaterThan(size.height * 0.1);
  expect(g.wy).toBeGreaterThan(1.2);
  expect(await page.evaluate(([x, y]) => window.__aq.whatIsAt(x, y), [g.x, g.y])).toBe('gull');
  await shot(page, info, '76-bay-gull');
  // somewhere over the bay it lets go: one more toy, which lands in the water
  await expect.poll(async () => (await bayWho(page)).gullDrops, { timeout: 9000 }).toBe(1);
  let who = await bayWho(page);
  expect(who.toys.length).toBe(4);
  expect((await gull()).cargo).toBe(null);
  // and away it flies: gone again, and the picture costs what it did before (plus the toy)
  await expect.poll(async () => (await gull()).flying, { timeout: 12_000 }).toBe(false);
  await page.waitForTimeout(1500);
  expect((await bayThings(page))[who.toys[3]].sub, 'the toy floats').toBeGreaterThan(0.1);
  expect((await bayPerf(page)).calls).toBe(calm.calls + 1);

  // a tap startles it: it lets go at once — this time a little fish
  await page.evaluate(() => window.__aq.app.world.launchGull(-1));
  expect((await gull()).cargo).toBe('fish');
  await expect.poll(async () => (await gull()).x, { timeout: 6000 }).toBeLessThan(size.width * 0.8);
  g = await gull();
  await page.touchscreen.tap(g.x, g.y);
  expect(await page.evaluate(() => window.__aq.app.world.play.last.type)).toBe('gull');
  await expect.poll(async () => (await bayWho(page)).gullDrops, { timeout: 1500 }).toBe(2);
  who = await bayWho(page);
  expect(who.gullTaps).toBe(1);
  expect(who.fishes.length).toBe(1);
  await expect.poll(async () => (await gull()).flying, { timeout: 12_000 }).toBe(false);

  // the bay is full of toys: it brings a fish instead, and never starts the big wave
  await page.evaluate(() => {
    const w = window.__aq.app.world;
    while (w.toys.length < 8) w.drop();
    w.giftIndex = 0;
    w.launchGull(1);
  });
  expect((await gull()).cargo).toBe('fish');
  await expect.poll(async () => (await bayWho(page)).gullDrops, { timeout: 12_000 }).toBe(3);
  who = await bayWho(page);
  expect({ toys: who.toys.length, fish: who.fishes.length, washes: who.washes }).toEqual({ toys: 8, fish: 2, washes: 0 });
  await expect.poll(async () => (await gull()).flying, { timeout: 12_000 }).toBe(false);

  // by itself: the first flight comes a few seconds after we arrive (here: at once)
  await page.evaluate(() => {
    const w = window.__aq.app.world;
    w.setAuto(true);
    for (const d of w.dolphins) d.nextLeap = 1e9;
    w.gull.wait = 0.2;
  });
  await expect.poll(async () => (await gull()).flying, { timeout: 3000 }).toBe(true);
  expect((await bayWho(page)).bad).toBe(0);
  expect(errors).toEqual([]);
});

// The draft a child left in the reef's factory: a puffer fish.
async function seedDraft(page, sea = []) {
  await swSettled(page);
  await page.evaluate(([key, seaList]) => localStorage.setItem(key, JSON.stringify({ v: 1, settings: { volume: 0.7, world: 'bay' }, fish: [], sea: seaList, draft: { shape: 3, color: '#ffd23f', colorIndex: 3, brush: '#ffd23f', filled: true, pattern: 2, eyes: 1, seed: 4242, kind: 'design', strokes: null, step: 0 } })), [KEY, sea]);
}

const factoryNow = (page) =>
  page.evaluate(() => {
    const f = window.__aq.app.factory;
    return { step: f.step, shape: f.draft.shape, only: f.only, sea: f.sea };
  });

test('in the dolphin bay the fish factory makes dolphins only: no shape step, saved in the sea — and the dolphin drops into the bay', async ({ page }, info) => {
  test.setTimeout(240_000);
  const errors = await openApp(page, '?autostart&nosw');
  await seedDraft(page);
  await reloadApp(page);
  expect(await page.evaluate(() => window.__aq.app.world.kind)).toBe('bay');
  await page.evaluate(() => window.__aq.app.world.setAuto(false));
  await hudReady(page);
  await openFactory(page);
  // it starts at the paint step with a dolphin on the stage; there is no shape to choose
  expect(await factoryNow(page)).toEqual({ step: 1, shape: 4, only: true, sea: true });
  await expect(page.locator('.fac-step').first()).toBeHidden();
  await expect(page.locator('.fac-step').nth(1)).toBeVisible();
  await expect(page.locator('.fac-options-0')).toBeHidden();
  await expect(page.locator('.fac-prev')).toHaveClass(/hidden/);
  expect(await page.evaluate(() => document.body.innerText.trim())).toBe('');
  await shot(page, info, '77-bay-factory');
  // on to the pattern step and back: the back arrow never leads to a shape step
  await tapEl(page, '.fac-next');
  expect((await factoryNow(page)).step).toBe(2);
  await tapEl(page, '.fac-prev');
  expect((await factoryNow(page)).step).toBe(1);
  await expect(page.locator('.fac-prev')).toHaveClass(/hidden/);
  // home without making one: the draft is still the puffer fish it was in the reef
  await tapEl(page, '.fac-home');
  await page.waitForFunction(() => window.__aq.app.view === 'aquarium' && !window.__aq.app.busy, null, { timeout: 15_000 });
  await page.waitForTimeout(300);
  expect(JSON.parse(await page.evaluate((key) => localStorage.getItem(key), KEY)).draft.shape % 4).toBe(3);

  // the magic wand: a surprise dolphin — and out it goes
  await hudReady(page);
  await openFactory(page);
  await tapEl(page, '.fac-wand');
  await page.waitForFunction(() => window.__aq.app.factory.step === 4 && !window.__aq.app.factory.magic, null, { timeout: 10_000 });
  expect((await factoryNow(page)).shape).toBe(4);
  await tapEl(page, '.fac-release');
  await page.waitForFunction(() => window.__aq.app.view === 'aquarium' && !window.__aq.app.busy, null, { timeout: 15_000 });
  // saved in the open sea's list, not the reef's
  const own = await page.evaluate(() => window.__aq.app.populations.ocean.own.map((d) => ({ id: d.id, shape: d.shape, kind: d.kind })));
  expect(own.length).toBe(1);
  expect(own[0].shape).toBe(4);
  expect(own[0].kind).toBe('wand');
  expect(await page.evaluate(() => window.__aq.app.populations.reef.own.length)).toBe(0);
  // …and here it comes, down from the sky, to play with the sea's own dolphin
  await expect.poll(async () => (await bayWho(page)).dolphins, { timeout: 6000 }).toEqual([own[0].id, 'sea-1']);
  const arriving = (await bayThings(page))[own[0].id];
  expect(arriving.wy, 'it drops in from above').toBeGreaterThan(1);
  await expect.poll(async () => (await bayThings(page))[own[0].id].sub, { timeout: 8000 }).toBeGreaterThan(0.9);
  await page.waitForTimeout(1500);
  expect((await bayReach(page)).out).toBeLessThanOrEqual(0.2);
  await page.evaluate(() => window.__aq.app.populations.ocean.saving);
  const stored = JSON.parse(await page.evaluate((key) => localStorage.getItem(key), KEY));
  expect(stored.sea.map((d) => d.shape)).toEqual([4]);
  expect(stored.fish).toEqual([]);
  // after a release the next one starts at the paint step again, a fresh dolphin
  await hudReady(page);
  await openFactory(page);
  expect(await factoryNow(page)).toEqual({ step: 1, shape: 4, only: true, sea: true });
  await tapEl(page, '.fac-home');
  await page.waitForFunction(() => window.__aq.app.view === 'aquarium' && !window.__aq.app.busy, null, { timeout: 15_000 });

  // in the open sea it is at home too (the four of the sea and our dolphin)
  await goWorld(page, 'ocean');
  const there = await page.evaluate(() => window.__aq.fish().map((f) => f.id));
  expect(there).toContain(own[0].id);
  expect(there.length).toBe(5);
  // there the factory is the sea's own again: the shape step is back
  await hudReady(page);
  await openFactory(page);
  expect((await factoryNow(page)).only).toBe(false);
  await expect(page.locator('.fac-step').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('a new dolphin in a full sea: the oldest of our own dolphins makes room — another animal only when we have no dolphin', async ({ page }) => {
  test.setTimeout(300_000);
  // eight of our own in the sea: six others (older, some of them from the magic wand) and two dolphins
  const others = seaAnimals(6).map((a, i) => ({ ...a, id: `other-${i}`, shape: 5 + (i % 3), kind: i % 2 ? 'wand' : 'design' }));
  const errors = await openBayWith(page, [...others, ...ownDolphins(2)]);
  expect((await bayWho(page)).dolphins).toEqual(['own-dolphin-1', 'own-dolphin-0', 'sea-1']);
  // a new dolphin from the bay's factory
  await hudReady(page);
  await openFactory(page);
  await tapEl(page, '.fac-wand');
  await page.waitForFunction(() => window.__aq.app.factory.step === 4 && !window.__aq.app.factory.magic, null, { timeout: 10_000 });
  await tapEl(page, '.fac-release');
  await page.waitForFunction(() => window.__aq.app.view === 'aquarium' && !window.__aq.app.busy, null, { timeout: 15_000 });
  let own = await page.evaluate(() => window.__aq.app.populations.ocean.own.map((d) => d.id));
  const fresh = own[own.length - 1];
  // the older of the two dolphins is gone; every other animal is still there
  expect(own.length).toBe(8);
  expect(own).toEqual([...others.map((a) => a.id), 'own-dolphin-1', fresh]);
  // in the bay the old one swims out to the side and the new one drops in
  await expect.poll(async () => (await bayWho(page)).dolphins, { timeout: 6000 }).toEqual([fresh, 'own-dolphin-1', 'sea-1']);
  await expect.poll(async () => (await bayWho(page)).leavers, { timeout: 15_000 }).toBe(0);
  expect(await page.evaluate(() => window.__aq.things().filter((t) => t.type === 'dolphin').length)).toBe(3);
  // …also after a reload
  await page.evaluate(() => window.__aq.app.populations.ocean.saving);
  await reloadApp(page);
  own = await page.evaluate(() => window.__aq.app.populations.ocean.own.map((d) => d.id));
  expect(own).toEqual([...others.map((a) => a.id), 'own-dolphin-1', fresh]);

  // the same from the open sea's own factory (straight through the population, as it does)
  const newDolphin = (id) => ({ id, born: Date.now(), kind: 'design', shape: 4, color: '#35d07f', pattern: 0, eyes: 0, glow: true, seed: 11, paint: null });
  const more = await openApp(page, '?autostart&nosw&ocean');
  await seedFish(page, [], [...others, ...ownDolphins(2)]);
  await reloadApp(page);
  await page.evaluate((d) => window.__aq.app.population.release(d), newDolphin('sea-made'));
  expect(await page.evaluate(() => window.__aq.app.populations.ocean.own.map((d) => d.id))).toEqual([...others.map((a) => a.id), 'own-dolphin-1', 'sea-made']);
  // a new shark is not a dolphin: the old rule — the oldest animal from the wand goes
  await page.evaluate((d) => window.__aq.app.population.release({ ...d, shape: 5 }), newDolphin('new-shark'));
  expect(await page.evaluate(() => window.__aq.app.populations.ocean.own.map((d) => d.id))).toEqual([...others.filter((a) => a.id !== 'other-1').map((a) => a.id), 'own-dolphin-1', 'sea-made', 'new-shark']);

  // no dolphin of our own: then (and only then) another animal makes room, by the old rule
  const eight = seaAnimals(8).map((a, i) => ({ ...a, id: `other-${i}`, shape: 5 + (i % 3), kind: i === 2 || i === 5 ? 'wand' : 'design' }));
  await seedFish(page, [], eight);
  await reloadApp(page);
  await page.evaluate((d) => window.__aq.app.population.release(d), newDolphin('first-dolphin'));
  expect(await page.evaluate(() => window.__aq.app.populations.ocean.own.map((d) => d.id))).toEqual([...eight.filter((a) => a.id !== 'other-2').map((a) => a.id), 'first-dolphin']);
  // …and a second new dolphin now takes the place of the first, not of another animal
  await page.evaluate((d) => window.__aq.app.population.release(d), newDolphin('second-dolphin'));
  expect(await page.evaluate(() => window.__aq.app.populations.ocean.own.map((d) => d.id))).toEqual([...eight.filter((a) => a.id !== 'other-2').map((a) => a.id), 'second-dolphin']);
  expect([...errors, ...more]).toEqual([]);
});

test('the dolphin bay stays within the budget when everybody is there: three dolphins, eight toys, six fish and the gull', async ({ page }, info) => {
  test.setTimeout(180_000);
  await openApp(page, '?autostart&nosw&bay');
  // (three painted dolphins: each has a painting of its own in memory)
  const tinyJpeg = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#35d07f';
    g.fillRect(0, 0, 512, 256);
    g.fillStyle = '#ffd23f';
    g.fillRect(120, 60, 200, 90);
    return c.toDataURL('image/jpeg', 0.7);
  });
  const errors = await openBayWith(page, ownDolphins(3).map((d) => ({ ...d, paint: tinyJpeg })));
  // (the first little fish of a visit builds its shape on the spot: how long does that take?)
  const hitch = await page.evaluate(() => {
    const w = window.__aq.app.world;
    const t0 = performance.now();
    w.addFish(0, 2);
    return performance.now() - t0;
  });
  await page.evaluate(() => {
    const w = window.__aq.app.world;
    while (w.toys.length < 8) w.drop();
    while (w.fishes.length < 6) w.addFish((Math.random() - 0.5) * 10, 2);
    w.launchGull(1);
  });
  await page.waitForTimeout(2500);
  const who = await bayWho(page);
  expect({ dolphins: who.dolphins.length, toys: who.toys.length, fish: who.fishes.length }).toEqual({ dolphins: 3, toys: 8, fish: 6 });
  expect((await page.evaluate(() => window.__aq.sky())).gull.flying).toBe(true);
  const perf = await bayPerf(page);
  console.log(`[${info.project.name}] bay, everybody there`, JSON.stringify(perf), `first fish ${hitch.toFixed(1)} ms`);
  expect(perf.calls).toBeLessThanOrEqual(90);
  expect(perf.tris).toBeLessThanOrEqual(250_000);
  await shot(page, info, '79-bay-everybody');
  // five new dolphins in a row (as the factory brings them): the ones that leave take their
  // paintings with them
  const before = await page.evaluate(() => window.__aq.perf());
  for (let i = 0; i < 5; i++) {
    await page.evaluate((d) => {
      const a = window.__aq.app;
      a.populations.ocean.ephemeral = true; // (nothing of this is to be saved)
      a.populations.ocean.release(d, 0, 'side');
      a.world.syncDolphins({ live: true });
    }, { ...ownDolphins(1, 10 + i)[0], paint: tinyJpeg });
    await page.waitForTimeout(400);
  }
  await expect.poll(async () => (await bayWho(page)).leavers, { timeout: 25_000 }).toBe(0);
  await page.waitForTimeout(500);
  const after = await page.evaluate(() => window.__aq.perf());
  expect((await bayWho(page)).dolphins).toEqual(['own-dolphin-14', 'own-dolphin-13', 'own-dolphin-12']);
  expect(after.textures).toBeLessThanOrEqual(before.textures);
  expect(after.geometries).toBeLessThanOrEqual(before.geometries);
  expect((await bayWho(page)).bad).toBe(0);
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------- the dolphin bay, stage 3: rings, a show, a fish from the hand

// Hang ring i in the air with its middle at (x, y), the way a gentle hand leaves it there.
const hangRing = (page, i, x, y) =>
  page.evaluate(
    ([i, x, y]) => {
      const r = window.__aq.app.world.rings[i];
      const b = r.body;
      Object.assign(b, { x, y: y - (r.cy - b.y), vx: 0, vy: 0, w: 0, a: 0, sub: 0, wet: false });
      r.hang();
    },
    [i, x, y],
  );

// The dolphins may leap again — through rings and up to a fish — but nothing else happens by
// itself: no gull, no leaps of their own.
const showOn = (page) =>
  page.evaluate(() => {
    const w = window.__aq.app.world;
    w.setAuto(true);
    w.gull.wait = 1e9;
    for (const d of w.dolphins) d.nextLeap = 1e9;
  });

const rings = (page) => page.evaluate(() => window.__aq.app.world.rings.map((r) => ({ id: r.id, state: r.state, x: r.cx, y: r.cy, angle: r.body.a, speed: Math.hypot(r.body.vx, r.body.vy), sub: r.body.sub, held: !!r.body.held, passedAt: r.passedAt ?? 0, passedBy: r.passedBy ?? null })));

// Wait for a number in the bay's stats (checked on every frame, so nothing is missed).
const whenStat = (page, key, value, timeout = 10_000) => page.waitForFunction(([key, value]) => window.__aq.app.world.stats[key] >= value, [key, value], { timeout, polling: 'raf' });

test('three rings stand in the water: a tap makes one hop like any toy — it never stays up by itself', async ({ page }, info) => {
  const errors = await openBay(page);
  const inner = await page.evaluate(() => ({ ...window.__aq.app.world.inner }));
  const at = (await rings(page)).map((r) => r.id);
  expect(at).toEqual(['ring-0', 'ring-1', 'ring-2']);
  for (const r of await rings(page)) {
    expect(r.state).toBe('afloat');
    expect(Math.abs(r.y), `${r.id}: its middle at the water line`).toBeLessThan(0.4);
    expect(Math.abs(r.angle), `${r.id} stands upright`).toBeLessThan(0.25);
    expect(r.sub).toBeGreaterThan(0.3);
    expect(r.x).toBeGreaterThan(inner.xMin);
    expect(r.x).toBeLessThan(inner.xMax);
  }
  // the toys keep their numbers, and the rings are no toys (never washed away, never counted)
  expect((await bayStats(page)).toys).toEqual(['ball-0', 'duck-1', 'buoy-2']);
  // a finger in the hole is on the ring
  const ring = (await bayThings(page))['ring-1'];
  expect(await page.evaluate(([x, y]) => window.__aq.whatIsAt(x, y), [ring.x, ring.y])).toBe('ring');
  // a tap: it hops up, comes down again and floats — it does not stay hanging in the air
  const hops = (await bayStats(page)).hops;
  await page.touchscreen.tap(ring.x, ring.y);
  expect((await bayStats(page)).hops).toBe(hops + 1);
  let top = -1;
  let hung = false;
  for (let i = 0; i < 30; i++) {
    const r = (await rings(page))[1];
    top = Math.max(top, r.y);
    hung = hung || r.state !== 'afloat';
    await page.waitForTimeout(100);
  }
  expect(top, 'it hops').toBeGreaterThan(0.6);
  expect(hung, 'it never hangs in the air').toBe(false);
  const after = (await rings(page))[1];
  expect(Math.abs(after.y)).toBeLessThan(0.5);
  expect(after.sub).toBeGreaterThan(0.3);
  // pushed up by something else (no finger): the same
  await page.evaluate(() => {
    window.__aq.app.world.rings[2].body.vy = 12;
  });
  hung = false;
  for (let i = 0; i < 25; i++) {
    hung = hung || (await rings(page))[2].state !== 'afloat';
    await page.waitForTimeout(100);
  }
  expect(hung).toBe(false);
  expect((await bayReach(page)).out).toBeLessThanOrEqual(0);
  expect((await bayStats(page)).bad).toBe(0);
  expect(errors).toEqual([]);
});

test('a ring let go gently up in the air stays there — thrown, it flies, falls and splashes like any toy', async ({ page, browserName }, info) => {
  test.skip(browserName !== 'chromium', 'touch drags need CDP');
  test.setTimeout(120_000);
  const errors = await openBay(page);
  const cdp = await page.context().newCDPSession(page);
  const height = page.viewportSize().height;
  // lift ring-1 slowly up into the sky, hold it still, let go
  let r = (await bayThings(page))['ring-1'];
  const up = height * 0.24;
  await touch(cdp, 'touchStart', [{ x: r.x, y: r.y, id: 1 }]);
  for (let i = 1; i <= 16; i++) {
    await touch(cdp, 'touchMove', [{ x: r.x + i * 3, y: r.y - (up * i) / 16, id: 1 }]);
    await page.waitForTimeout(30);
  }
  await page.waitForTimeout(350);
  expect((await rings(page))[1].state, 'in the hand it does not hang by itself').toBe('afloat');
  await touch(cdp, 'touchEnd', []);
  await page.waitForTimeout(1500);
  let ring = (await rings(page))[1];
  expect(ring.state, 'it stays hanging').toBe('aloft');
  expect(ring.y, 'up in the air').toBeGreaterThan(1.8);
  expect(ring.speed).toBeLessThan(0.6);
  expect(Math.abs(ring.angle), 'upright').toBeLessThan(0.2);
  const hangingAt = ring.y;
  await shot(page, info, '82-bay-ring-aloft');
  // a tap on it: it gives a little and stays where it is
  r = (await bayThings(page))['ring-1'];
  expect(r.aloft).toBe(true);
  await page.touchscreen.tap(r.x, r.y);
  await page.waitForTimeout(800);
  ring = (await rings(page))[1];
  expect(ring.state).toBe('aloft');
  expect(Math.abs(ring.y - hangingAt)).toBeLessThan(0.5);

  // ring-2 is THROWN up (the finger is still moving fast when it lets go): it never hangs
  const splashes = (await bayStats(page)).splashes;
  r = (await bayThings(page))['ring-2'];
  await touch(cdp, 'touchStart', [{ x: r.x, y: r.y, id: 1 }]);
  for (let i = 1; i <= 8; i++) {
    await touch(cdp, 'touchMove', [{ x: r.x - i * 6, y: r.y - i * 30, id: 1 }]);
    await page.waitForTimeout(16);
  }
  await touch(cdp, 'touchEnd', []);
  let hung = false;
  let top = -1;
  for (let i = 0; i < 40; i++) {
    const now = (await rings(page))[2];
    hung = hung || now.state !== 'afloat';
    top = Math.max(top, now.y);
    await page.waitForTimeout(100);
  }
  expect(top, 'it flies').toBeGreaterThan(2);
  expect(hung, 'a thrown ring never hangs').toBe(false);
  ring = (await rings(page))[2];
  expect(Math.abs(ring.y), 'it floats again').toBeLessThan(0.6);
  expect((await bayStats(page)).splashes).toBeGreaterThan(splashes);

  // ring-0 is dragged along the water and let go gently there: it just floats
  r = (await bayThings(page))['ring-0'];
  await touch(cdp, 'touchStart', [{ x: r.x, y: r.y, id: 1 }]);
  for (let i = 1; i <= 8; i++) {
    await touch(cdp, 'touchMove', [{ x: r.x + i * 8, y: r.y, id: 1 }]);
    await page.waitForTimeout(30);
  }
  await page.waitForTimeout(350);
  await touch(cdp, 'touchEnd', []);
  await page.waitForTimeout(1200);
  expect((await rings(page))[0].state).toBe('afloat');

  // thrown as hard as can be, twenty times: nothing leaves the picture
  let worst = -Infinity;
  for (let i = 0; i < 20; i++) {
    await page.evaluate((i) => {
      const w = window.__aq.app.world;
      const a = i * 2.4;
      w.physics.release(w.rings[i % 3].body, Math.cos(a) * 60, Math.abs(Math.sin(a)) * 60 + 4);
    }, i);
    await page.waitForTimeout(350);
    worst = Math.max(worst, (await bayReach(page)).out);
  }
  expect(worst).toBeLessThanOrEqual(0.2);
  expect((await bayStats(page)).bad).toBe(0);
  expect(errors).toEqual([]);
});

test('a ring hanging in front of a cloud: a finger in its hole takes the ring, not the cloud', async ({ page }) => {
  const errors = await openBay(page);
  const cloud = await cloudNow(page);
  expect(cloud).toBeTruthy();
  // (nothing glides or leaps while the tests' switch is off: the ring hangs right there)
  const where = await page.evaluate(([x, y]) => {
    const w = window.__aq.app.world;
    const p = w.play.toWorld(x, y, w.toys[0].mesh.position.clone());
    return { x: p.x, y: p.y };
  }, [cloud.x, cloud.y]);
  await hangRing(page, 0, where.x, where.y);
  await page.waitForTimeout(400);
  expect(await page.evaluate(([x, y]) => window.__aq.whatIsAt(x, y), [cloud.x, cloud.y])).toBe('ring');
  await page.touchscreen.tap(cloud.x, cloud.y);
  await page.waitForTimeout(300);
  const who = await bayWho(page);
  expect(await page.evaluate(() => window.__aq.app.world.play.last)).toEqual({ type: 'ring', id: 'ring-0' });
  expect(who.cloudTaps).toBe(0);
  expect(who.toys.length).toBe(3);
  expect((await rings(page))[0].state).toBe('aloft');
  // beside the ring the cloud is a cloud again
  const other = await page.evaluate((i) => window.__aq.sky().clouds.find((c) => c.i !== i && c.x > 90 && c.x < innerWidth - 90 && c.y > 70) ?? null, cloud.i);
  if (other) {
    await page.touchscreen.tap(other.x, other.y);
    await page.waitForTimeout(200);
    expect((await bayWho(page)).cloudTaps).toBe(1);
  }
  expect(errors).toEqual([]);
});

for (const [name, query] of [['', ''], [' — also on a slow device', '&simslow=25']]) {
  test(`a ring hung in the air: a dolphin leaps right through it, with confetti — and the ring sinks down again${name}`, async ({ page }, info) => {
    test.setTimeout(120_000);
    await page.addInitScript(seedRandom);
    const errors = await openBay(page, query);
    await showOn(page);
    await hangRing(page, 1, 0.6, 2.5);
    // the dolphin swims down for its run-up, leaps — and goes through
    await whenStat(page, 'ringJumps', 1, 12_000);
    if (!query) await shot(page, info, '83-bay-ring-jump');
    let who = await bayWho(page);
    expect({ jumps: who.ringJumps, misses: who.ringMisses }).toEqual({ jumps: 1, misses: 0 });
    const through = await page.evaluate(() => {
      const w = window.__aq.app.world;
      const r = w.rings[1];
      const d = w.dolphins.find((k) => k.id === r.passedBy);
      return { dy: Math.abs(d.body.y - r.cy), mode: d.mode };
    });
    expect(through.mode).toBe('air');
    expect(through.dy, 'through the hole').toBeLessThan(1);
    // the cheer, the dolphin back in the water, the ring down again and afloat
    await whenStat(page, 'shows', 1, 8000);
    await expect.poll(() => page.evaluate(() => window.__aq.app.world.dolphin.mode), { timeout: 6000 }).toBe('swim');
    await expect.poll(async () => (await rings(page))[1].state, { timeout: 8000 }).toBe('afloat');
    await page.waitForTimeout(1500);
    const ring = (await rings(page))[1];
    expect(Math.abs(ring.y)).toBeLessThan(0.6);
    // one leap for one lift: nothing more happens by itself
    await page.waitForTimeout(2500);
    who = await bayWho(page);
    expect({ jumps: who.ringJumps, shows: who.shows }).toEqual({ jumps: 1, shows: 1 });
    expect((await bayReach(page)).out).toBeLessThanOrEqual(0.2);
    expect(who.bad).toBe(0);
    expect(errors).toEqual([]);
  });
}

test('a show: three rings in the air are leapt through one after the other from the left — then the big cheer', async ({ page }, info) => {
  test.setTimeout(240_000);
  await page.addInitScript(seedRandom);
  // with the one dolphin of a new bay
  const errors = await openBay(page);
  await showOn(page);
  const inner = await page.evaluate(() => ({ ...window.__aq.app.world.inner }));
  const w = inner.xMax - inner.xMin;
  const mid = (inner.xMin + inner.xMax) / 2;
  // (hung up out of their own order: it is where they hang that counts, from the left)
  const places = [[2, mid - w * 0.24, 2.3], [0, mid, 3.2], [1, mid + w * 0.24, 1.9]];
  for (const [i, x, y] of places) await hangRing(page, i, x, y);
  await whenStat(page, 'ringJumps', 1, 20_000);
  await shot(page, info, '84-bay-show'); // (through the first; the other two still hang)
  await whenStat(page, 'ringJumps', 3, 40_000);
  await whenStat(page, 'shows', 1, 10_000);
  await page.waitForTimeout(350);
  await shot(page, info, '85-bay-show-cheer');
  let state = await rings(page);
  expect([...state].sort((a, b) => a.passedAt - b.passedAt).map((r) => r.id)).toEqual(['ring-2', 'ring-0', 'ring-1']);
  let who = await bayWho(page);
  expect({ jumps: who.ringJumps, shows: who.shows }).toEqual({ jumps: 3, shows: 1 });
  expect(who.ringMisses).toBeLessThanOrEqual(1);
  await expect.poll(async () => (await rings(page)).every((r) => r.state === 'afloat'), { timeout: 12_000 }).toBe(true);
  expect(who.bad).toBe(0);

  // with three dolphins they take turns
  const more = await openBayWith(page, ownDolphins(3));
  await showOn(page);
  for (const [i, x, y] of places) await hangRing(page, i, x, y);
  await whenStat(page, 'ringJumps', 3, 40_000);
  await whenStat(page, 'shows', 1, 10_000);
  state = await rings(page);
  expect([...state].sort((a, b) => a.passedAt - b.passedAt).map((r) => r.id)).toEqual(['ring-2', 'ring-0', 'ring-1']);
  expect(new Set(state.map((r) => r.passedBy)).size, 'more than one dolphin took part').toBeGreaterThan(1);
  who = await bayWho(page);
  expect({ jumps: who.ringJumps, shows: who.shows }).toEqual({ jumps: 3, shows: 1 });
  // never two of them on a run-up or in the air by their own will at once… they all land again
  await expect.poll(() => page.evaluate(() => window.__aq.app.world.dolphins.every((d) => d.mode === 'swim')), { timeout: 10_000 }).toBe(true);
  expect((await bayReach(page)).out).toBeLessThanOrEqual(0.2);
  expect(who.bad).toBe(0);
  expect([...errors, ...more]).toEqual([]);
});

test('wherever a ring is hung — low, high, right by an edge — it ends up where a dolphin can leap through it', async ({ page }, info) => {
  test.setTimeout(300_000);
  await page.addInitScript(seedRandom);
  const errors = await openBay(page);
  await showOn(page);
  const inner = await page.evaluate(() => ({ ...window.__aq.app.world.inner }));
  const tune = await page.evaluate(() => ({ ...window.__aq.app.tune }));
  const w = inner.xMax - inner.xMin;
  const top = inner.yMax - 1.2;
  // twelve places: across the whole width, from just over the water to right under the top
  const places = [];
  for (let i = 0; i < 12; i++) places.push([inner.xMin + 0.6 + ((w - 1.2) * ((i * 5) % 12)) / 11, 1.5 + ((top - 1.5) * ((i * 7) % 12)) / 11]);
  let misses = 0;
  for (const [n, [x, y]] of places.entries()) {
    await hangRing(page, n % 3, x, y);
    // where it hangs when a dolphin sets off for it: with room for the run-up and the
    // landing, and not too high (it has glided there by itself)
    await page.waitForFunction(() => window.__aq.app.world.dolphins.some((d) => d.jump), null, { timeout: 15_000, polling: 'raf' });
    const r = (await rings(page))[n % 3];
    expect(r.x, `place ${n}: away from the left edge`).toBeGreaterThan(inner.xMin + tune.jumpRoom - 0.4);
    expect(r.x, `place ${n}: away from the right edge`).toBeLessThan(inner.xMax - tune.jumpRoom + 0.4);
    expect(r.y, `place ${n}: no higher than a dolphin leaps`).toBeLessThan(tune.jumpMaxY + 0.4);
    await whenStat(page, 'ringJumps', n + 1, 20_000);
    await expect.poll(async () => (await rings(page))[n % 3].state, { timeout: 10_000 }).toBe('afloat');
    await expect.poll(() => page.evaluate(() => window.__aq.app.world.dolphin.mode), { timeout: 8000 }).toBe('swim');
    const now = (await bayWho(page)).ringMisses;
    if (now > misses) console.log(`[${info.project.name}] a miss at place ${n}: ring hung at ${x.toFixed(2)}, ${y.toFixed(2)}, leapt at ${r.x.toFixed(2)}, ${r.y.toFixed(2)}`);
    misses = now;
  }
  console.log(`[${info.project.name}] twelve rings: ${misses} misses`);
  expect(misses, 'hardly ever a miss').toBeLessThanOrEqual(2);
  expect((await bayReach(page)).out).toBeLessThanOrEqual(0.2);
  expect((await bayWho(page)).bad).toBe(0);
  expect(errors).toEqual([]);
});

test('a finger always wins: a ring in a hand is not leapt through, a ring grabbed in mid-leap is the child\'s — and nobody waits for ever', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'touch drags need CDP');
  test.setTimeout(180_000);
  await page.addInitScript(seedRandom);
  // (here a ring nobody can leap through gives up after 4 s instead of 15)
  const errors = await openBay(page, '&tune=ringPatience:4');
  const cdp = await page.context().newCDPSession(page);
  await showOn(page);
  // a ring held up in the air by a finger: no dolphin sets off
  let r = (await bayThings(page))['ring-1'];
  const up = page.viewportSize().height * 0.22;
  await touch(cdp, 'touchStart', [{ x: r.x, y: r.y, id: 1 }]);
  for (let i = 1; i <= 12; i++) {
    await touch(cdp, 'touchMove', [{ x: r.x, y: r.y - (up * i) / 12, id: 1 }]);
    await page.waitForTimeout(30);
  }
  await page.waitForTimeout(3000);
  expect(await page.evaluate(() => window.__aq.app.world.dolphins.some((d) => d.jump))).toBe(false);
  expect((await bayWho(page)).ringJumps).toBe(0);
  // let go gently: now it hangs, and a dolphin sets off…
  await page.waitForTimeout(300);
  await touch(cdp, 'touchEnd', []);
  await page.waitForFunction(() => window.__aq.app.world.dolphins.some((d) => d.jump && d.jump.phase === 'flight'), null, { timeout: 12_000, polling: 'raf' });
  // …and in mid-leap the child takes the ring away again
  r = (await bayThings(page))['ring-1'];
  await touch(cdp, 'touchStart', [{ x: r.x, y: r.y, id: 1 }]);
  await touch(cdp, 'touchMove', [{ x: r.x + 160, y: r.y - 20, id: 1 }]);
  await page.waitForTimeout(300);
  expect((await rings(page))[1].held).toBe(true);
  // the dolphin simply lands; nothing breaks
  await expect.poll(() => page.evaluate(() => window.__aq.app.world.dolphin.mode), { timeout: 8000 }).toBe('swim');
  expect(await page.evaluate(() => window.__aq.app.world.show.jumpers.length)).toBe(0);
  // thrown away: it falls and floats (a throw never hangs)
  for (let i = 1; i <= 6; i++) {
    await touch(cdp, 'touchMove', [{ x: r.x + 160 + i * 20, y: r.y - 20 - i * 12, id: 1 }]);
    await page.waitForTimeout(16);
  }
  await touch(cdp, 'touchEnd', []);
  await expect.poll(async () => Math.abs((await rings(page))[1].y) < 0.7 && (await rings(page))[1].state === 'afloat', { timeout: 8000 }).toBe(true);

  // the only dolphin is in a child's hand: the ring waits a while, then sinks down by itself
  const before = (await bayWho(page)).ringJumps;
  const d = (await bayThings(page))['sea-1'];
  await touch(cdp, 'touchStart', [{ x: d.x, y: d.y, id: 2 }]);
  await touch(cdp, 'touchMove', [{ x: d.x + 10, y: d.y + 10, id: 2 }]);
  await page.waitForTimeout(200);
  expect((await bayThings(page))['sea-1'].held).toBe(true);
  const inner = await page.evaluate(() => ({ ...window.__aq.app.world.inner }));
  await hangRing(page, 0, (inner.xMin + inner.xMax) / 2 + 2, 2.4);
  await page.waitForTimeout(2500);
  expect((await rings(page))[0].state).toBe('aloft');
  await expect.poll(async () => (await rings(page))[0].state, { timeout: 9000 }).toBe('afloat');
  expect((await bayWho(page)).ringJumps).toBe(before);
  await touch(cdp, 'touchEnd', []);
  expect((await bayWho(page)).bad).toBe(0);
  expect(errors).toEqual([]);
});

test('a little fish held up over the water: a dolphin leaps up, takes it out of the hand — and lets it go again under water', async ({ page, browserName }, info) => {
  test.skip(browserName !== 'chromium', 'touch drags need CDP');
  test.setTimeout(180_000);
  await page.addInitScript(seedRandom);
  const errors = await openBay(page);
  const cdp = await page.context().newCDPSession(page);
  // (an orange fish: easy to tell from the blue dolphin in the pictures)
  await page.evaluate((list) => {
    const w = window.__aq.app.world;
    w.addFish(1.5, -1.6, { vy: 0, dna: { ...list[0], color: '#ff8a3d' } });
  }, ownFishDNA(1));
  await page.waitForTimeout(2000);
  await showOn(page);
  const id = (await bayWho(page)).fishes[0];
  const lift = async (pointer, thing, to) => {
    await touch(cdp, 'touchStart', [{ x: thing.x, y: thing.y, id: pointer }]);
    for (let i = 1; i <= 12; i++) {
      await touch(cdp, 'touchMove', [{ x: thing.x, y: thing.y + ((to - thing.y) * i) / 12, id: pointer }]);
      await page.waitForTimeout(30);
    }
  };
  const height = page.viewportSize().height;
  // under water in the hand: nothing happens
  let f = (await bayThings(page))[id];
  await lift(1, f, f.y + 20);
  await page.waitForTimeout(2500);
  expect(await page.evaluate(() => window.__aq.app.world.dolphins.some((d) => d.jump))).toBe(false);
  await touch(cdp, 'touchEnd', []);
  await page.waitForTimeout(600);
  // a toy held up over the water: nothing happens either
  const duck = (await bayThings(page))['duck-1'];
  await lift(1, duck, height * 0.25);
  await page.waitForTimeout(2500);
  expect(await page.evaluate(() => window.__aq.app.world.dolphins.some((d) => d.jump))).toBe(false);
  await touch(cdp, 'touchEnd', []);
  await page.waitForTimeout(2500);

  // the fish held up over the water: here comes the dolphin
  f = (await bayThings(page))[id];
  const held = { x: f.x, y: height * 0.27 };
  await lift(1, f, held.y);
  // (in the hand it lies level, the right way up — not dangling by its tail like a caught fish)
  await page.waitForTimeout(500);
  expect(Math.abs(Math.sin(await page.evaluate(() => window.__aq.app.world.fishes[0].body.a))), 'the fish lies level in the hand').toBeLessThan(0.5);
  await page.waitForFunction(() => window.__aq.app.world.dolphins.some((d) => d.jump && d.jump.phase === 'flight'), null, { timeout: 12_000, polling: 'raf' });
  await shot(page, info, '86-bay-fish-leap');
  await whenStat(page, 'fishTaken', 1, 6000);
  await shot(page, info, '87-bay-fish-taken');
  // out of the hand: the finger holds nothing now — and moving it and lifting it does nothing
  let state = await page.evaluate(() => {
    const w = window.__aq.app.world;
    const fish = w.fishes[0];
    return { carried: fish.carried, held: !!fish.body.held, grabs: w.play.grabs, inPhysics: w.physics.bodies.includes(fish.body), listed: w.actors().includes(fish), hops: w.stats.hops, count: w.fishes.length };
  });
  expect(state).toEqual({ carried: true, held: false, grabs: 0, inPhysics: false, listed: false, hops: state.hops, count: 1 });
  await touch(cdp, 'touchMove', [{ x: held.x + 40, y: held.y + 30, id: 1 }]);
  await touch(cdp, 'touchMove', [{ x: held.x + 80, y: held.y + 60, id: 1 }]);
  await touch(cdp, 'touchEnd', []);
  expect((await bayWho(page)).hops).toBe(state.hops);
  // down it dives — and lets the fish go: there it swims again
  await whenStat(page, 'fishFreed', 1, 10_000);
  await page.waitForTimeout(450);
  await shot(page, info, '88-bay-fish-free');
  await page.waitForTimeout(2500);
  state = await page.evaluate(() => {
    const w = window.__aq.app.world;
    const fish = w.fishes[0];
    return { carried: fish.carried, inPhysics: w.physics.bodies.includes(fish.body), listed: w.actors().includes(fish), sub: fish.body.sub, count: w.fishes.length, carry: w.dolphins.some((d) => d.carry), feeding: !!w.show.feed };
  });
  expect(state.sub, 'it swims under water again').toBeGreaterThan(0.9);
  expect(state).toEqual({ carried: false, inPhysics: true, listed: true, sub: state.sub, count: 1, carry: false, feeding: false });

  // once more — and this time a finger takes the dolphin while it has the fish in its mouth:
  // it lets the fish go at once
  f = (await bayThings(page))[id];
  await lift(1, f, height * 0.27);
  await whenStat(page, 'fishTaken', 2, 15_000);
  const d = (await bayThings(page))['sea-1'];
  await touch(cdp, 'touchStart', [{ x: held.x, y: held.y, id: 1 }, { x: d.x, y: d.y, id: 2 }]);
  await whenStat(page, 'fishFreed', 2, 3000);
  expect(await page.evaluate(() => window.__aq.app.world.dolphins.some((k) => k.carry))).toBe(false);
  await touch(cdp, 'touchEnd', []);
  const who = await bayWho(page);
  expect(who.fishes.length).toBe(1);
  expect(who.bad).toBe(0);
  expect(errors).toEqual([]);
});

test('whoever goes away in the middle of it all is forgotten at once: a fish in a dolphin\'s mouth is back in the water', async ({ page }) => {
  test.setTimeout(240_000);
  await page.addInitScript(seedRandom);
  const errors = await openBayWith(page, ownDolphins(3));
  await showOn(page);
  // A fish in the mouth of the oldest of our dolphins (as if it had just taken it from a hand).
  const carry = () =>
    page.evaluate(() => {
      const w = window.__aq.app.world;
      const fish = w.fishes[0] ?? w.addFish(0, -1.5, { vy: 0 });
      const dolphin = w.dolphins[w.dolphins.length - 1];
      w.show.feed = { fish, dolphin, phase: 'leap', t: 0 };
      w.show.take(w.show.feed);
      return { fish: fish.id, dolphin: dolphin.id, carried: fish.carried };
    });
  const tidy = () =>
    page.evaluate(() => {
      const w = window.__aq.app.world;
      const fish = w.fishes[0];
      return { fishes: w.fishes.length, carried: fish.carried, inPhysics: w.physics.bodies.includes(fish.body), carry: w.dolphins.some((d) => d.carry) || w.leavers.some((d) => d.carry), feed: !!w.show.feed, jumpers: w.show.jumpers.every((j) => w.dolphins.includes(j.dolphin)) };
    });
  const ok = { fishes: 1, carried: false, inPhysics: true, carry: false, feed: false, jumpers: true };
  // a newer dolphin arrives from the factory: the oldest swims out — without the fish
  let had = await carry();
  expect(had.carried).toBe(true);
  await hangRing(page, 1, 0.5, 2.4);
  await page.evaluate((d) => {
    const a = window.__aq.app;
    a.populations.ocean.ephemeral = true; // (nothing of this is to be saved)
    a.populations.ocean.release(d, 0, 'side');
    a.world.syncDolphins({ live: true });
  }, ownDolphins(1, 10)[0]);
  expect(await tidy()).toEqual(ok);
  expect((await bayWho(page)).dolphins).not.toContain(had.dolphin);
  // the parents delete our own animals in the middle of a leap, with a fish in a mouth
  await page.waitForFunction(() => window.__aq.app.world.dolphins.some((d) => d.jump), null, { timeout: 15_000, polling: 'raf' });
  had = await carry();
  await page.evaluate(() => {
    const a = window.__aq.app;
    a.populations.ocean.clearOwn();
    a.world.syncDolphins();
  });
  expect((await bayWho(page)).dolphins).toEqual(['sea-1']);
  expect(await tidy()).toEqual(ok);
  await page.waitForTimeout(1500);
  // off to the reef and back in the middle of a leap, a fish in the mouth again
  await hangRing(page, 2, -1, 2.2);
  await page.waitForFunction(() => window.__aq.app.world.dolphins.some((d) => d.jump), null, { timeout: 15_000, polling: 'raf' });
  had = await carry();
  await hudReady(page);
  await page.evaluate(() => window.__aq.app.switchWorld('reef'));
  await page.waitForFunction(() => window.__aq.app.world.kind === 'reef' && !window.__aq.app.busy, null, { timeout: 20_000 });
  await hudReady(page);
  await page.evaluate(() => window.__aq.app.switchWorld('bay'));
  await page.waitForFunction(() => window.__aq.app.world.kind === 'bay' && !window.__aq.app.busy, null, { timeout: 20_000 });
  expect(await tidy()).toEqual(ok);
  await page.waitForTimeout(2000);
  expect((await bayWho(page)).bad).toBe(0);
  expect(errors).toEqual([]);
});

test('with everything that happens by itself switched off, nobody leaps: a ring just hangs, a fish stays in the hand', async ({ page }) => {
  const errors = await openBay(page);
  await page.evaluate((list) => window.__aq.app.world.addFish(1.5, -1.5, { vy: 0, dna: list[0] }), ownFishDNA(1));
  await page.waitForTimeout(1500);
  await hangRing(page, 1, 0.5, 2.4);
  // (a finger holds the fish up over the water)
  await page.evaluate(() => {
    const w = window.__aq.app.world;
    const b = w.fishes[0].body;
    w.physics.grab(b, 91, b.x, b.y);
    w.physics.moveGrab(b, b.x, 2.2);
  });
  await page.waitForTimeout(4000);
  const who = await bayWho(page);
  expect({ jumps: who.ringJumps, taken: who.fishTaken, shows: who.shows }).toEqual({ jumps: 0, taken: 0, shows: 0 });
  expect(await page.evaluate(() => window.__aq.app.world.dolphins.some((d) => d.jump))).toBe(false);
  expect((await rings(page))[1].state).toBe('aloft');
  // …and it does not glide about either
  expect(Math.abs((await rings(page))[1].x - 0.5)).toBeLessThan(0.3);
  expect(errors).toEqual([]);
});

test('turning the iPad: everything ends up inside the new picture', async ({ page }, info) => {
  const errors = await openBay(page);
  // spread the toys right out to the cushions first
  await page.evaluate(() => {
    const w = window.__aq.app.world;
    w.toys[0].body.x = w.inner.xMin + 1;
    w.toys[2].body.x = w.inner.xMax - 0.8;
    w.dolphin.body.x = w.inner.xMax - 2;
  });
  await page.waitForTimeout(500);
  const size = page.viewportSize();
  await page.setViewportSize({ width: size.height, height: size.width });
  await page.waitForTimeout(4000);
  const reach = await bayReach(page);
  expect(reach.out, 'inside the picture').toBeLessThanOrEqual(0);
  expect(reach.cushion, 'inside the cushions').toBeLessThan(0.3);
  for (const t of Object.values(await bayThings(page))) {
    expect(t.visible, `${t.id} on screen`).toBe(true);
    if (t.type !== 'dolphin') expect(Math.abs(t.wy), `${t.id} floats`).toBeLessThan(1.1);
  }
  await shot(page, info, '77-bay-turned');
  // (the floor lies at another height now, so the sea weed was planted again — just this once)
  expect(await page.evaluate(() => window.__aq.app.world.scenery.planted())).toBe(2);
  // …and back again
  await page.setViewportSize(size);
  await page.waitForTimeout(3000);
  expect((await bayReach(page)).out).toBeLessThanOrEqual(0);
  expect((await bayStats(page)).bad).toBe(0);
  expect(errors).toEqual([]);
});

const bayPerf = (page) =>
  page.evaluate(() => {
    const p = window.__aq.perf();
    return { calls: p.sceneCalls, tris: p.sceneTriangles, tier: p.tier, fps: p.fps, frameMs: p.frameMs, worlds: p.worlds, geometries: p.geometries, textures: p.textures, programs: p.programs };
  });

test('the dolphin bay stays within the budget — also when it is full of toys', async ({ page }, info) => {
  const errors = await openBay(page);
  await page.evaluate(() => {
    const w = window.__aq.app.world;
    while (w.toys.length < 8) w.drop();
  });
  await page.waitForTimeout(3000);
  const perf = await bayPerf(page);
  console.log(`[${info.project.name}] bay, 8 toys`, JSON.stringify(perf));
  expect(perf.calls).toBeLessThanOrEqual(90);
  expect(perf.tris).toBeLessThanOrEqual(250_000);
  await shot(page, info, '78-bay-full');
  expect(errors).toEqual([]);
});

test('with two and with three worlds in memory the bay costs no more than on its own', async ({ page, browserName }, info) => {
  // on its own
  let errors = await openBay(page);
  await page.waitForTimeout(2500);
  const alone = await bayPerf(page);
  // reef → bay: two worlds built
  errors = errors.concat(await openApp(page, '?autostart&nosw'));
  await hudReady(page);
  const go = async (kind) => {
    await page.evaluate((k) => window.__aq.app.switchWorld(k), kind);
    await page.waitForFunction((k) => window.__aq.app.world.kind === k && !window.__aq.app.busy, kind, { timeout: 20_000 });
    await page.evaluate(() => window.__aq.app.worlds.bay?.setAuto(false)); // (no gull, no leaps: only what is always there)
    await hudReady(page);
    await page.waitForTimeout(4500);
  };
  await go('bay');
  const two = await bayPerf(page);
  // …then the open sea too, and back to the bay: three
  await go('reef');
  await go('ocean');
  await go('bay');
  const three = await bayPerf(page);
  console.log(`[${info.project.name}] bay alone`, JSON.stringify(alone));
  console.log(`[${info.project.name}] bay, 2 worlds`, JSON.stringify(two));
  console.log(`[${info.project.name}] bay, 3 worlds`, JSON.stringify(three));
  expect(two.worlds).toBe(2);
  expect(three.worlds).toBe(3);
  for (const p of [two, three]) {
    // a world that is not shown is not drawn: the same draw calls and triangles
    expect(p.calls).toBe(alone.calls);
    expect(p.tris).toBe(alone.tris);
    // (headless Chromium renders in software: its frame times say nothing about the iPad)
    if (browserName === 'webkit') expect(p.tier, 'the quality tier holds').toBe(alone.tier);
  }
  // what stays in memory grows, of course — but only by the worlds themselves
  expect(three.geometries).toBeGreaterThan(alone.geometries);
  expect(three.textures).toBeLessThan(alone.textures + 60);
  expect(errors).toEqual([]);
});

test('ten times round the three worlds: nothing piles up in memory after the first round', async ({ page }, info) => {
  test.setTimeout(300_000);
  const errors = await openApp(page, '?autostart&nosw');
  await hudReady(page);
  const go = async (kind) => {
    await page.evaluate((k) => window.__aq.app.switchWorld(k), kind);
    await page.waitForFunction((k) => window.__aq.app.world.kind === k && !window.__aq.app.busy, kind, { timeout: 30_000 });
    await page.evaluate(() => window.__aq.app.worlds.bay?.setAuto(false)); // (a gull dropping a toy is not what we measure)
  };
  const memory = () =>
    page.evaluate(() => {
      const p = window.__aq.perf();
      return { geometries: p.geometries, textures: p.textures, programs: p.programs, worlds: p.worlds };
    });
  const rounds = [];
  for (let round = 0; round < 10; round++) {
    const seen = {};
    for (const kind of ['ocean', 'bay', 'reef']) {
      await go(kind);
      await page.waitForTimeout(round === 0 ? 3000 : 500); // (the first visit: let everything be drawn once)
      seen[kind] = await memory();
    }
    rounds.push(seen);
  }
  console.log(`[${info.project.name}] ten rounds`, JSON.stringify(rounds.map((r) => [r.ocean, r.bay, r.reef].map((m) => `${m.geometries}/${m.textures}/${m.programs}`).join(' '))));
  // after the first full round (back in the reef) all three worlds are built…
  const first = rounds[0].reef;
  expect(first.worlds).toBe(3);
  // …and from then on nothing grows: not in any world, not in any round
  for (const [i, round] of rounds.slice(1).entries()) {
    for (const kind of ['ocean', 'bay', 'reef']) {
      for (const key of ['geometries', 'textures', 'programs']) expect(round[kind][key], `${key} in the ${kind}, round ${i + 2}`).toBeLessThanOrEqual(first[key]);
      expect(round[kind].worlds).toBe(3);
    }
  }
  // the bay's sea weed is planted once, not again on every visit
  expect(await page.evaluate(() => window.__aq.app.worlds.bay.scenery.planted())).toBe(1);
  expect(errors).toEqual([]);
});

// ---------------------------------------------------------------- unchanged: the reef and the sea

// The reef and the open sea must look exactly as they did before the dolphin bay came along
// (it touches the shared shaders). Frozen time (?freeze), the fixed layout seed and a seeded
// Math.random make the picture the same on every run; the reference pictures in
// tests/fixtures/before-bay were made with the version before the bay — see CLAUDE.md for
// when and how they may be made again. (Quality tier 2 as on the iPad, but one canvas pixel
// per CSS pixel and no dither noise, to keep the pictures small.)
function seedRandom() {
  let s = 20261218;
  Math.random = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test.describe('unchanged', () => {
  test.use({ deviceScaleFactor: 1 });
  for (const [name, query] of [['reef-day', ''], ['reef-night', '&night'], ['sea-day', '&ocean'], ['sea-night', '&ocean&night']]) {
    test(`the reef and the sea look exactly as before the bay: ${name}`, async ({ page }, info) => {
      test.skip(!info.project.name.endsWith('landscape'), 'the reference pictures are landscape');
      await page.addInitScript(seedRandom);
      const errors = await openApp(page, `?autostart&nosw&quality=2&freeze=360${query}`);
      await page.waitForFunction(() => window.__aq.frozen === true, null, { timeout: 60_000 });
      expect(await page.evaluate(() => window.__aq.perf().dpr)).toBe(1);
      const png = await page.evaluate(() => window.__aq.capture());
      expect(Buffer.from(png.split(',')[1], 'base64')).toMatchSnapshot(`${name}.png`, { threshold: 0, maxDiffPixels: 0 });
      expect(errors).toEqual([]);
    });
  }
});
