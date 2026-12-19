// The on-screen buttons: feed, day/night, the world button, the fish factory and a discreet
// sound toggle. They react on pointerdown (toddlers press and hold, slide and tap
// imprecisely) with a squishy press.
//
// The world button unfolds three bubbles, one for each world: a tap on one goes straight
// there. A tap anywhere else folds them up again (and still does what it would have done),
// and so do a few seconds without a tap. In the dolphin bay a toy under the finger wins over
// a bubble (`onYield`): a child reaching for the ball never changes world by accident.
//
// Nothing here may call Math.random or make a sound before a child taps: the buttons are
// made before the first world is built, and the picture tests count on the same random
// numbers reaching the reef and the sea every time.

import { ICONS } from './icons.js';

const WORLD_ICON = { reef: ICONS.toReef, ocean: ICONS.toSea, bay: ICONS.toBay };
const MENU_TIME = 5000; // the bubbles fold up by themselves (ms)
const MENU_GUARD = 350; // a second tap this soon after opening is a toddler's double tap (ms)
const MENU_OUT = 560; // …and this is how long they take to pop out (see world-pop in the CSS)
const MENU_IN = 200;

export class Hud {
  constructor({ onFeed, onNight, onSound, onFactory, onPick, onYield = () => false, canOpen = () => true, onMenu = () => {} }) {
    this.el = document.getElementById('hud');
    this.feed = document.getElementById('btn-feed');
    this.night = document.getElementById('btn-night');
    this.sound = document.getElementById('btn-sound');
    this.factory = document.getElementById('btn-factory');
    this.world = document.getElementById('btn-world');
    this.factory.innerHTML = ICONS.factory;
    this.world.innerHTML = ICONS.worlds;
    this.menu = document.getElementById('world-menu');
    this.picks = [...this.menu.querySelectorAll('.world-pick')];
    this.handlers = { onPick, onYield, canOpen, onMenu };
    this.menuOpen = false;
    this.kind = null;
    for (const pick of this.picks) {
      pick.innerHTML = WORLD_ICON[pick.dataset.kind];
      this.bind(pick, (e) => this.pick(pick.dataset.kind, e));
    }
    // a tap anywhere else folds the bubbles up — and goes on to whatever was tapped
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (this.menuOpen && !this.menu.contains(e.target) && !this.world.contains(e.target)) this.closeMenu(true);
      },
      true,
    );
    this.bind(this.feed, onFeed);
    this.bind(this.night, onNight);
    this.bind(this.sound, onSound);
    this.bind(this.factory, onFactory);
    this.bind(this.world, () => this.toggleMenu());
  }

  bind(btn, fn) {
    const release = () => btn.classList.remove('pressed');
    btn.addEventListener(
      'pointerdown',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        btn.classList.add('pressed');
        setTimeout(release, 260);
        fn(e);
      },
      { passive: false },
    );
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('pointerleave', release);
  }

  show() {
    this.el.classList.add('show');
  }

  hide() {
    this.closeMenu();
    this.el.classList.remove('show');
  }

  toggleMenu() {
    if (!this.menuOpen) this.openMenu();
    else if (performance.now() - this.openedAt > MENU_GUARD) this.closeMenu(true);
  }

  openMenu() {
    if (this.menuOpen || !this.el.classList.contains('show') || !this.handlers.canOpen()) return;
    this.menuOpen = true;
    this.openedAt = performance.now();
    clearTimeout(this.foldTimer);
    this.menu.classList.remove('in');
    this.menu.classList.add('out');
    this.world.classList.add('is-open');
    this.outTimer = setTimeout(() => this.menu.classList.add('open'), MENU_OUT);
    this.idleTimer = setTimeout(() => this.closeMenu(true), MENU_TIME);
    this.handlers.onMenu('open');
  }

  // (quietly when the buttons go away anyway: a new world or the factory has its own sounds)
  closeMenu(sound = false) {
    if (!this.menuOpen) return;
    this.menuOpen = false;
    clearTimeout(this.outTimer);
    clearTimeout(this.idleTimer);
    this.menu.classList.remove('out', 'open');
    this.menu.classList.add('in');
    this.world.classList.remove('is-open');
    this.foldTimer = setTimeout(() => this.menu.classList.remove('in'), MENU_IN);
    if (sound) this.handlers.onMenu('close');
  }

  pick(kind, e) {
    if (!this.menuOpen) return;
    this.closeMenu();
    // (the finger goes on to the toy: the bubble must not keep hold of it)
    if (this.handlers.onYield(e)) {
      try {
        e.target.releasePointerCapture?.(e.pointerId);
      } catch {
        /* not captured */
      }
      return;
    }
    if (kind === this.kind) this.handlers.onMenu('here');
    else this.handlers.onPick(kind);
  }

  setNight(on) {
    this.night.classList.toggle('is-night', on);
  }

  setMuted(muted) {
    this.sound.classList.toggle('is-muted', muted);
  }

  // The bubble of the world we are in wears a golden ring.
  setWorld(kind) {
    this.kind = kind;
    for (const pick of this.picks) {
      const here = pick.dataset.kind === kind;
      pick.classList.toggle('here', here);
      if (here) pick.setAttribute('aria-current', 'true');
      else pick.removeAttribute('aria-current');
    }
    this.el.classList.toggle('in-bay', kind === 'bay'); // (no fish factory in the bay yet)
  }
}
