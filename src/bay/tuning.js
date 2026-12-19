// Every number that decides how the dolphin bay FEELS, in one place — so it is easy to
// fine-tune after a child has tried it on the real iPad. The physics, the water, the toys,
// the dolphins and the fingers all read from TUNE (at the moment they need a number, never
// when a module loads), so a change here — or ?tune=gravity:18,throwScale:1.2 in the address
// for one visit — is all it takes. Plain numbers only (no three.js, no `location`): the
// physics can still be run in Node.

export const TUNE = {
  // ---------------------------------------------------------------- the six to try first

  // GRAVITY (units/s²): how fast things fall, and how high a throw goes.
  gravity: 22,

  // THROWING: the fastest a finger can throw (units/s), a factor on the finger's own speed
  // (1: exactly as fast as the finger), and the last stretch of the finger's way that is
  // measured (ms).
  throwMax: 24,
  throwScale: 1,
  throwWindow: 110,

  // THE GRIP: the finger's spring and its damping (stiffer and more damped: the thing sticks
  // to the finger; softer: it swings behind), how much of its weight a held thing loses
  // (1: weightless in the hand), and how generously a finger catches (a factor on the
  // thing's own size on the screen, and never less than so many px).
  grabK: 230,
  grabC: 27,
  grabLift: 0.8,
  pickReach: 1.12,
  pickMin: 56,

  // SPLASHES: a factor on every splash (drops, rings and sound together), and how big a
  // splash must be (0 … 1) to sound like a real splash instead of a little "bloop".
  splashScale: 1,
  splashSound: 0.3,

  // THE EDGES: where the soft cushions begin, as fractions of the picture's width (sides)
  // and height (top, and the sandy floor above the bottom) — and never less than `edgeLeast`
  // units, which is what the hardest throw needs to be caught.
  edgeSide: 0.06,
  edgeTop: 0.09,
  edgeBottom: 0.115,
  edgeLeast: 1.25,

  // TAP OR DRAG: shorter than this (ms) and moved less than this (px) is a tap, not a throw.
  tapMs: 320,
  tapPx: 14,

  // ---------------------------------------------------------------- the rest

  maxSpeed: 30, // nothing ever moves faster (units/s)…
  maxSpin: 26, // …or spins faster (rad/s)
  resist: 10, // wave-making resistance at the surface
  lift: 1.2, // how much the water rises around what sinks in
  wallK: 520, // the cushions' spring…
  wallC: 46, // …and damping
  maxGrabs: 5, // fingers holding something at once

  // the waves
  waveSpeed: 6.5, // how fast waves travel (units/s)
  waveSpring: 5.0, // pull back to rest
  waveDamping: 0.85, // waves calm down within a few seconds
  waveSponge: 7.0, // extra damping outside the picture: waves run out instead of bouncing back
  waveMax: 2.2,

  // the big wave that washes the oldest toys away
  washSpeed: 8.5,
  washHeight: 1.55,
  washWidth: 2.3,
  washCount: 3, // how many of the oldest toys it takes
  maxToys: 8,

  // the toys: weight, how high they float (0.3: high on the water … 1: hovering), bounce
  ballMass: 0.5,
  ballDensity: 0.28,
  ballBounce: 0.78,
  ballAirDrag: 0.07,
  duckMass: 1,
  duckDensity: 0.4,
  duckBounce: 0.35,
  buoyMass: 2,
  buoyDensity: 0.5,
  buoyBounce: 0.25,

  // the dolphins
  dolphinMass: 3,
  dolphinDensity: 0.93,
  dolphinCruise: 3.1, // swimming speed (units/s)
  dolphinPush: 2.6, // how hard it swims towards the speed it wants
  leapUp: 10.5, // a leap of its own: speed upwards…
  leapAcross: 5.2, // …and sideways
  hopUp: 7, // a tap on a dolphin in the air
  maxDolphins: 3, // the children's own dolphins from the open sea, the newest first

  // throw and catch: a ball coming down near a dolphin is bumped up again with its nose
  bumpUp: 13, // how fast the ball goes up again (units/s; 13 is about half way up the sky)
  bumpSprint: 9, // how fast a dolphin sprints to get under the ball (units/s)
  bumpPush: 9, // …and how hard it pushes off to get there
  bumpMax: 3, // bumps in a row before it lets the ball land (a child's touch starts anew)

  // the little fish
  maxFish: 6,
  fishLength: 0.72, // (the body; with its tail a fish is about a third of a dolphin)

  // the clouds and the gull
  cloudPause: 0.35, // a cloud gives one thing per tap, not faster than this (s)
  gullFirst: 8, // seconds after arriving until the first gull flies by…
  gullMin: 25, // …and between its flights after that, at least…
  gullMax: 45, // …and at most
  gullSpeed: 3.2, // units/s

  // the rings: a finger lets one go GENTLY up in the air, and there it stays for a dolphin
  ringRadius: 1.05,
  ringCalm: 3, // "gently": the finger's speed at letting go, at most (units/s) — faster is a throw
  ringClear: 0.4, // …and its lowest point at least this far above the water (units)
  ringWait: 0.5, // it hangs still this long before a dolphin sets off (s)
  ringPatience: 15, // nobody can leap through it: it sinks down by itself after this long (s)

  // the leap through a ring (and up to a fish in a hand)
  jumpMaxY: 4.2, // the highest a ring may hang over the water: as high as a dolphin can leap
  jumpRoom: 2.6, // …and no nearer the side cushions than this (run-up and landing)
  jumpAcross: 4.6, // how fast the leap goes sideways (units/s)
  jumpSprint: 7, // how fast a dolphin swims to its run-up (units/s)
  jumpPush: 12, // how hard it pushes off on the run-up

  // a little fish held over the water: a dolphin leaps up and takes it out of the hand
  feedClear: 0.7, // the fish at least this far over the water (units)…
  feedWait: 0.35, // …for this long (s)
  feedMaxY: 4.5, // the highest a dolphin can take it
  feedCarry: 1.1, // how long it carries the fish under water before letting it go (s)
};

// What ?tune may change, and how far: a wrong number must never let a toy leave the screen,
// bring the edges closer to the iPad's own swipes than they are, or blow the budget.
const LIMITS = {
  gravity: [6, 50],
  throwMax: [8, 28],
  throwScale: [0.3, 2],
  throwWindow: [40, 180],
  grabK: [60, 500],
  grabC: [8, 60],
  grabLift: [0, 1],
  pickReach: [0.8, 2],
  pickMin: [30, 110],
  splashScale: [0.2, 2.5],
  splashSound: [0.05, 0.9],
  edgeSide: [0.06, 0.2],
  edgeTop: [0.09, 0.25],
  edgeBottom: [0.115, 0.25],
  edgeLeast: [1.25, 2.5],
  tapMs: [120, 700],
  tapPx: [6, 40],
  resist: [4, 20],
  waveSpeed: [3, 9],
  waveDamping: [0.3, 3],
  ballMass: [0.2, 2],
  ballDensity: [0.15, 0.8],
  ballBounce: [0.2, 0.9],
  dolphinCruise: [1.5, 6],
  leapUp: [6, 14],
  hopUp: [3, 12],
  bumpUp: [6, 18],
  bumpSprint: [3, 14],
  bumpMax: [0, 10],
  fishLength: [0.5, 1.4],
  gullFirst: [2, 60],
  gullMin: [5, 120],
  gullMax: [5, 240],
  gullSpeed: [1.5, 6],
  ringCalm: [0.5, 12],
  ringClear: [0, 2],
  ringWait: [0.1, 5],
  ringPatience: [4, 120],
  jumpMaxY: [2, 4.4],
  jumpAcross: [2, 8],
  feedClear: [0.2, 3],
  feedWait: [0, 3],
  feedCarry: [0.3, 5],
};

// ?tune=name:value,name:value — for one visit, never saved. Unknown names, anything that is
// not a number and anything outside its limits is left out. Returns what was changed.
export function applyTune(text) {
  const changed = [];
  for (const part of String(text ?? '').split(',')) {
    const [name, raw] = part.split(':');
    const limit = LIMITS[name];
    const value = Number(raw);
    if (!limit || raw === undefined || raw === '' || !Number.isFinite(value)) continue;
    if (value < limit[0] || value > limit[1]) continue;
    TUNE[name] = value;
    changed.push([name, value]);
  }
  return changed;
}
