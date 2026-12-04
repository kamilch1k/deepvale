// Boss health bar (top centre), short toasts, and a pickup feed; repeats of one item (picked up or
// crafted) merge into one counting line.
import { el, setText } from './dom.js';

const TOAST_MS = 3200;
const PICKUP_MS = 2600;
const MAX_TOASTS = 4;
const MAX_PICKUPS = 5;
// Boss bar width is redrawn only when the fraction moves by at least this much.
const BOSS_STEP = 0.002;
const NIGHT_TEXT = 'Night falls. The dead are stirring.';
const DAY_TEXT = 'Dawn breaks over the valley.';
const KILL_TEXTS = { dragon: 'The dragon has fallen.' };

export class BossBar {
  constructor(parent) {
    this.root = el('div', 'boss hidden', parent);
    this.name = el('div', 'boss-name', this.root);
    const track = el('div', 'boss-track', this.root);
    this.lag = el('div', 'boss-lag', track);
    this.fill = el('div', 'boss-fill', track);
    this.frac = null;
  }

  set(name, frac) {
    if (frac === null) {
      if (this.frac !== null) this.root.classList.add('hidden');
      this.frac = null;
      return;
    }
    setText(this.name, name);
    if (this.frac !== null && Math.abs(frac - this.frac) < BOSS_STEP) return;
    if (this.frac === null) this.root.classList.remove('hidden');
    this.frac = frac;
    const width = `${Math.max(0, Math.min(1, frac)) * 100}%`;
    this.fill.style.width = width;
    this.lag.style.width = width;
  }
}

// A column of short-lived lines; a line with a key is refreshed in place instead of stacking.
class Feed {
  constructor(parent, className, lifeMs, max) {
    this.root = el('div', className, parent);
    this.lifeMs = lifeMs;
    this.max = max;
    this.byKey = new Map();
    this.live = [];
  }

  push(text, key) {
    let entry = key !== undefined ? this.byKey.get(key) : undefined;
    if (entry) {
      clearTimeout(entry.timer);
      setText(entry.node, text);
    } else {
      entry = { node: el('div', 'feed-line', this.root, text), key, timer: 0 };
      if (key !== undefined) this.byKey.set(key, entry);
      this.live.push(entry);
      if (this.live.length > this.max) this.expire(this.live[0]);
    }
    entry.timer = setTimeout(() => this.expire(entry), this.lifeMs);
    return entry;
  }

  // The line stops being addressable at once and leaves the DOM after its fade.
  expire(entry) {
    clearTimeout(entry.timer);
    this.live.splice(this.live.indexOf(entry), 1);
    if (entry.key !== undefined) this.byKey.delete(entry.key);
    entry.node.classList.add('leaving');
    entry.node.addEventListener('transitionend', () => entry.node.remove(), { once: true });
  }
}

export class Notices {
  constructor(game, parent) {
    this.game = game;
    this.toasts = new Feed(parent, 'toasts', TOAST_MS, MAX_TOASTS);
    this.pickups = new Feed(parent, 'pickups', PICKUP_MS, MAX_PICKUPS);
    this.pickupCounts = new Map();
    game.events.on('item:picked', ({ item, count }) => this.picked(item, count));
    this.craftCounts = new Map();
    game.events.on('craft', ({ recipe, times }) => this.crafted(recipe.out, recipe.count * times));
    game.events.on('time:night', () => this.toast(NIGHT_TEXT));
    game.events.on('time:day', () => this.toast(DAY_TEXT));
    game.events.on('mob:killed', ({ kind }) => {
      if (KILL_TEXTS[kind]) this.toast(KILL_TEXTS[kind]);
    });
  }

  toast(text) {
    this.toasts.push(text);
  }

  picked(item, count) {
    const total = this.addUp(this.pickups, this.pickupCounts, item, count);
    const entry = this.pickups.push(`+${total}  ${this.game.items.itemName(item)}`, item);
    entry.node.classList.add('num');
  }

  // Crafting the same thing again while its toast is up counts on in that toast.
  crafted(item, count) {
    const total = this.addUp(this.toasts, this.craftCounts, item, count);
    this.toasts.push(`Crafted ${total} ${this.game.items.itemName(item)}`, item);
  }

  // Running total for a keyed feed line: restarts once the line has gone.
  addUp(feed, counts, item, count) {
    const total = (feed.byKey.has(item) ? counts.get(item) : 0) + count;
    counts.set(item, total);
    return total;
  }
}
