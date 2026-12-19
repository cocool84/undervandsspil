// Renders listening samples of the dolphin bay's sounds, exactly as the app would play them:
// offline through the real output chain (in a browser, since Node has no Web Audio), then
// WAV → m4a with macOS's afconvert. New sounds are listened to before they go into the game.
//   npm run listen        → listen/*.m4a (the folder is not in the repository)

import { spawn, execFileSync } from 'node:child_process';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'listen');
const URL = 'http://127.0.0.1:8765/';
const RATE = 44100;

// the dev server (started here if it is not running already)
let server = null;
const up = async () => fetch(URL).then((r) => r.ok, () => false);
if (!(await up())) {
  server = spawn('python3', ['-m', 'http.server', '8765', '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
  for (let i = 0; i < 50 && !(await up()); i++) await new Promise((r) => setTimeout(r, 100));
}

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(`${URL}?autostart&nosw`);
await page.waitForFunction(() => window.__aq?.ready === true, null, { timeout: 60_000 });

// Each sample: seconds, whether the bay's background plays, and effects at their times.
const samples = await page.evaluate(async () => {
  const { renderOffline } = await import('/src/audio/analysis.js');
  const { buildChain, AMBIENCE_LEVEL } = await import('/src/audio/engine.js');
  const { Ambience } = await import('/src/audio/ambience.js');
  const { RECIPES } = await import('/src/audio/synth.js');
  const volume = window.__aq.app.audio.volume;
  const render = async ({ seconds, bay = false, sounds = [] }) => {
    const data = await renderOffline(seconds, (ctx, dest) => {
      const master = buildChain(ctx, volume, dest);
      if (bay) {
        const bus = ctx.createGain();
        bus.gain.value = AMBIENCE_LEVEL;
        bus.connect(master);
        const amb = new Ambience(ctx, bus);
        amb.start({ live: false });
        amb.setScene('bay');
        let seed = 2026;
        const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        amb.scheduleBubbles(seconds, rnd);
        amb.scheduleSurf(seconds, rnd);
        amb.scheduleGulls(seconds, rnd);
      }
      for (const [t, name, opts] of sounds) RECIPES[name](ctx, master, t, opts ?? {});
    });
    // 16-bit, as text (a page can only hand plain values back)
    const pcm = new Int16Array(data.length);
    for (let i = 0; i < data.length; i++) pcm[i] = Math.max(-1, Math.min(1, data[i])) * 32767;
    let s = '';
    const bytes = new Uint8Array(pcm.buffer);
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const dolphin = { kind: 4, trick: 'jump', base: 7 };
  return {
    // 1: the bay's background on its own — surf, and a gull far away after nine seconds
    '1-bugt-baggrund': await render({ seconds: 26, bay: true }),
    // 2: the same with play on top, to hear the balance
    '2-bugt-med-leg': await render({
      seconds: 26,
      bay: true,
      sounds: [
        [4.0, 'plop', { note: 7, gain: 0.11 }],
        [5.2, 'splash', { gain: 0.16, bubbles: 3 }],
        [7.0, 'boing', { gain: 0.11 }],
        [8.4, 'animalTune', dolphin],
        [11.5, 'bloop', { note: 9 }],
        [13.0, 'gull', {}],
        [15.5, 'splash', { gain: 0.2, bubbles: 4 }],
        [17.0, 'animalTune', { ...dolphin, trick: 'flip' }],
        [20.0, 'gull', {}],
        [22.0, 'boing', { gain: 0.11 }],
      ],
    }),
    // 3 and 4: the two gulls, each three times (alone, so the sound itself is clear)
    '3-maage-A': await render({ seconds: 7.5, sounds: [[0.3, 'gull', { flute: false }], [2.6, 'gull', { flute: false, note: 10 }], [4.9, 'gull', { flute: false, note: 8 }]] }),
    '4-maage-B': await render({ seconds: 8.5, sounds: [[0.3, 'gull', { flute: true }], [3.0, 'gull', { flute: true, note: 10 }], [5.7, 'gull', { flute: true, note: 8 }]] }),
    // 5: a show with three rings and its big cheer, over the bay's background: the busiest
    // the bay ever sounds (a splash and a whistle for each leap, the harp a step higher each
    // time, then the fanfare)
    '5-show-finale': await render({
      seconds: 16,
      bay: true,
      sounds: [
        [3.0, 'splash', { gain: 0.14, bubbles: 2 }],
        [3.7, 'harp', { from: 5, count: 6, step: 0.045, gain: 0.06 }],
        [3.78, 'animalTune', { ...dolphin, short: true }],
        [4.6, 'splash', { gain: 0.18, bubbles: 3 }],
        [5.4, 'splash', { gain: 0.14, bubbles: 2 }],
        [6.1, 'harp', { from: 7, count: 6, step: 0.045, gain: 0.06 }],
        [6.18, 'animalTune', { ...dolphin, short: true }],
        [7.0, 'splash', { gain: 0.18, bubbles: 3 }],
        [7.8, 'splash', { gain: 0.14, bubbles: 2 }],
        [8.5, 'harp', { from: 9, count: 6, step: 0.045, gain: 0.06 }],
        [8.58, 'animalTune', { ...dolphin, short: true }],
        [9.4, 'splash', { gain: 0.18, bubbles: 3 }],
        [10.3, 'fanfare', { gain: 0.07 }],
      ],
    }),
  };
});
await browser.close();
server?.kill();

function wav(pcm) {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); // PCM
  head.writeUInt16LE(1, 22); // mono
  head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}

await mkdir(out, { recursive: true });
for (const [name, base64] of Object.entries(samples)) {
  const file = path.join(out, `${name}.wav`);
  await writeFile(file, wav(Buffer.from(base64, 'base64')));
  execFileSync('afconvert', ['-f', 'm4af', '-d', 'aac', '-b', '128000', file, path.join(out, `${name}.m4a`)]);
  await rm(file);
  console.log(`listen/${name}.m4a`);
}
