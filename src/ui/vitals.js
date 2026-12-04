// Health and hunger as segmented gauges above the hotbar, breath bubbles under water,
// and the red edge vignette that flashes on a hit and pulses when health is low.
import { el, svg, setText } from './dom.js';

const POINTS_PER_SEGMENT = 2;
const MAX_HUNGER = 20;
const LOW_HEALTH = 4;
const BUBBLES = 10;
const HURT_FLASH_MS = 650;
const HURT_FLASH_MIN = 0.35;
// A hit of this many points or more gives the strongest flash.
const HURT_FLASH_FULL_AT = 6;

// Original glyphs drawn for this game: a blood drop for health, a loaf for hunger.
const DROP_PATH = 'M8 1C8 1 2 8.2 2 11.5a6 6 0 0 0 12 0C14 8.2 8 1 8 1Z';
const LOAF_PATH = 'M1.5 12.5V9.5C1.5 5.6 4.4 3.5 8 3.5s6.5 2.1 6.5 6v3a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1Z';
const LOAF_SCORE = 'M5 6.5l1.4 2.2M8 5.8l1.4 2.4M11 6.5l1.2 2';

function glyph(parent, className, paths) {
  const icon = svg('svg', { class: `vital-glyph ${className}`, viewBox: '0 0 16 16' }, parent);
  for (const [d, cls] of paths) svg('path', { d, class: cls }, icon);
  return icon;
}

class Gauge {
  constructor(parent, className, max, paths) {
    this.root = el('div', `gauge ${className}`, parent);
    glyph(this.root, className, paths);
    const track = el('div', 'gauge-track', this.root);
    this.fills = [];
    for (let i = 0; i < max / POINTS_PER_SEGMENT; i++) {
      this.fills.push(el('div', 'gauge-fill', el('div', 'gauge-seg', track)));
    }
    this.label = el('span', 'gauge-num num', this.root);
    this.value = -1;
  }

  set(value) {
    const v = Math.max(0, Math.round(value));
    if (v === this.value) return;
    this.value = v;
    this.fills.forEach((fill, i) => {
      const part = Math.min(POINTS_PER_SEGMENT, Math.max(0, v - i * POINTS_PER_SEGMENT));
      fill.style.width = `${(part / POINTS_PER_SEGMENT) * 100}%`;
    });
    setText(this.label, String(v));
  }
}

export class Vitals {
  constructor(game, parent) {
    this.game = game;
    this.vignette = el('div', 'vignette', parent);
    this.lowGlow = el('div', 'vignette vignette-low', parent);
    this.root = el('div', 'vitals', parent);
    const player = game.player;
    this.health = new Gauge(this.root, 'health', player.maxHealth, [[DROP_PATH, 'glyph-fill']]);
    this.hunger = new Gauge(this.root, 'hunger', MAX_HUNGER, [[LOAF_PATH, 'glyph-fill'], [LOAF_SCORE, 'glyph-line']]);
    this.air = el('div', 'air hidden', this.root);
    this.bubbles = Array.from({ length: BUBBLES }, () => el('span', 'bubble', this.air));
    this.airShown = -1;
    this.low = false;
    game.events.on('player:hurt', ({ amount }) => this.flash(amount));
  }

  update() {
    const p = this.game.player;
    this.health.set(p.health);
    this.hunger.set(p.hunger);
    const low = !p.dead && p.health <= LOW_HEALTH;
    if (low !== this.low) {
      this.low = low;
      this.lowGlow.classList.toggle('on', low);
      this.health.root.classList.toggle('low', low);
    }
    this.updateAir(p);
  }

  // Shown only if the controller tracks breath (`air` / `maxAir`) and the player is short of it.
  updateAir(p) {
    const full = p.air === undefined || p.air >= p.maxAir;
    const shown = full ? BUBBLES : Math.ceil((Math.max(0, p.air) / p.maxAir) * BUBBLES);
    if (shown === this.airShown) return;
    this.airShown = shown;
    this.air.classList.toggle('hidden', full);
    this.bubbles.forEach((b, i) => b.classList.toggle('popped', i >= shown));
  }

  flash(amount) {
    const strength = Math.min(1, HURT_FLASH_MIN + (1 - HURT_FLASH_MIN) * (amount / HURT_FLASH_FULL_AT));
    this.vignette.animate([{ opacity: strength }, { opacity: 0 }], { duration: HURT_FLASH_MS, easing: 'ease-out' });
  }
}
