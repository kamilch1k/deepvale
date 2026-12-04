// The nine-slot belt at the bottom of the screen and the held item's name that fades in on a switch.
import { el, setText } from './dom.js';
import { createSlot, renderSlot } from './slotView.js';
import { HOTBAR_SIZE } from '../items/inventory.js';

const NAME_SHOW_MS = 1800;

export class Hotbar {
  constructor(game, parent) {
    this.game = game;
    this.name = el('div', 'held-name', parent);
    this.root = el('div', 'hotbar', parent);
    this.views = [];
    for (let i = 0; i < HOTBAR_SIZE; i++) {
      const view = createSlot(this.root, 'hot-slot');
      el('span', 'slot-key num', view.root, String(i + 1));
      this.views.push(view);
    }
    this.dirty = true;
    this.selected = -1;
    this.heldItem = null;
    this.nameTimer = 0;
    game.events.on('inventory:changed', () => {
      this.dirty = true;
    });
  }

  update() {
    const inv = this.game.inventory;
    if (this.dirty) {
      this.dirty = false;
      for (let i = 0; i < HOTBAR_SIZE; i++) renderSlot(this.views[i], inv.slots[i], this.game);
    }
    const switched = inv.selected !== this.selected;
    if (switched) {
      this.views[this.selected]?.root.classList.remove('selected');
      this.selected = inv.selected;
      this.views[this.selected].root.classList.add('selected');
    }
    const held = inv.slots[this.selected]?.item ?? null;
    if (switched || held !== this.heldItem) {
      this.heldItem = held;
      this.showName(held);
    }
  }

  showName(item) {
    clearTimeout(this.nameTimer);
    if (item === null) {
      this.name.classList.remove('show');
      return;
    }
    setText(this.name, this.game.items.itemName(item));
    this.name.classList.add('show');
    this.nameTimer = setTimeout(() => this.name.classList.remove('show'), NAME_SHOW_MS);
  }
}
