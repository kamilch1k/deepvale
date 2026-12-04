// The pack screen (E): 27 storage slots and the 9-slot belt, a stack carried on the mouse,
// item tooltips, throwing by clicking outside the panels, and the crafting list beside it.
import * as THREE from 'three';
import { el, setText } from './dom.js';
import { createSlot, renderSlot } from './slotView.js';
import { clickSlot, rightClickSlot, shiftClickSlot, stow } from './slotOps.js';
import { HOTBAR_SIZE, SLOT_COUNT } from '../items/inventory.js';
import { CraftingList } from './craftingUI.js';

const STORAGE_ROWS = 3;
const THROW_REACH = 0.6;
const THROW_SPEED = 5;
const THROW_LIFT = 1.5;
// Seconds before a thrown stack can be picked up again, so it leaves the hand.
const THROW_PICKUP_DELAY = 1.5;
// The carried stack is centred on the pointer; the tooltip sits just below-right of it.
const TOOLTIP_OFFSET = 14;

const lookDir = new THREE.Vector3();
const DIGGING_TOOLS = new Set(['pick', 'axe', 'shovel']);

// Tooltip text: the name, then what the item does and how worn it is.
function describe(def, stack) {
  const lines = [def.name];
  if (def.kind === 'sword') lines.push(`Damage ${def.damage}`);
  else if (DIGGING_TOOLS.has(def.kind)) lines.push(`Digs ${def.speed}× faster · Damage ${def.damage}`);
  else if (def.kind === 'bow') lines.push(`Arrows hit for up to ${def.arrowDamage}`);
  else if (def.food) lines.push(`Restores ${def.food} hunger`);
  if (stack.durability !== undefined) lines.push(`Wear ${stack.durability} / ${def.durability}`);
  return lines.join('\n');
}

export class InventoryScreen {
  constructor(game, parent) {
    this.game = game;
    this.root = el('div', 'screen inventory-screen hidden', parent);
    const row = el('div', 'inventory-row', this.root);
    const pack = el('div', 'panel pack-panel', row);
    el('h2', 'panel-title', pack, 'Pack');
    this.views = new Array(SLOT_COUNT);
    const storage = el('div', 'slot-grid storage', pack);
    for (let i = HOTBAR_SIZE; i < HOTBAR_SIZE * (STORAGE_ROWS + 1); i++) this.addSlot(storage, i);
    el('div', 'panel-subtitle', pack, 'Belt');
    const belt = el('div', 'slot-grid belt', pack);
    for (let i = 0; i < HOTBAR_SIZE; i++) this.addSlot(belt, i);
    el('div', 'panel-hint', pack, 'Right-click splits · Shift-click moves · Click outside to throw');
    this.crafting = new CraftingList(game, row);

    this.carried = createSlot(this.root, 'carried');
    this.tooltip = el('div', 'tooltip hidden', this.root);
    this.limitOf = (item) => game.items.stackSize(item);
    this.cursor = null;
    this.hovered = -1;
    this.visible = false;

    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
    this.root.addEventListener('mousedown', (e) => {
      if (e.target === this.root || e.target === row) this.throwFromCursor(e.button === 2);
    });
    addEventListener('mousemove', (e) => {
      if (this.visible) this.follow(e.clientX, e.clientY);
    });
    game.events.on('inventory:changed', () => {
      if (this.visible) this.refresh();
    });
  }

  addSlot(parent, i) {
    const view = createSlot(parent);
    view.root.addEventListener('mousedown', (e) => this.onSlot(i, e));
    view.root.addEventListener('mouseenter', () => this.hover(i));
    view.root.addEventListener('mouseleave', () => this.hover(-1));
    this.views[i] = view;
  }

  show(station) {
    this.visible = true;
    this.crafting.show(station);
    this.refresh();
    this.root.classList.remove('hidden');
  }

  // Whatever is still on the mouse goes back into the pack, or is thrown if the pack is full.
  hide() {
    this.visible = false;
    this.root.classList.add('hidden');
    this.hover(-1);
    if (!this.cursor) return;
    const rest = stow(this.slots, this.cursor, 0, SLOT_COUNT, this.limitOf);
    this.cursor = null;
    if (rest) this.throwStack(rest);
    this.changed();
  }

  get slots() {
    return this.game.inventory.slots;
  }

  onSlot(i, e) {
    if (e.button === 0 && e.shiftKey && !this.cursor) shiftClickSlot(this.slots, i, HOTBAR_SIZE, this.limitOf);
    else if (e.button === 0) this.cursor = clickSlot(this.slots, i, this.cursor, this.limitOf);
    else if (e.button === 2) this.cursor = rightClickSlot(this.slots, i, this.cursor, this.limitOf);
    else return;
    this.game.audio?.play('click', { volume: 0.3 });
    this.changed();
    this.follow(e.clientX, e.clientY);
  }

  // The inventory:changed listener redraws the screen while it is open.
  changed() {
    this.game.events.emit('inventory:changed');
  }

  refresh() {
    for (let i = 0; i < SLOT_COUNT; i++) renderSlot(this.views[i], this.slots[i], this.game);
    renderSlot(this.carried, this.cursor, this.game);
    this.carried.root.classList.toggle('hidden', !this.cursor);
    this.crafting.refresh();
    this.hover(this.hovered);
  }

  follow(x, y) {
    if (this.cursor) this.carried.root.style.transform = `translate(${x}px, ${y}px)`;
    if (this.hovered >= 0) this.tooltip.style.transform = `translate(${x + TOOLTIP_OFFSET}px, ${y + TOOLTIP_OFFSET}px)`;
  }

  hover(i) {
    this.hovered = i;
    const stack = i >= 0 && !this.cursor ? this.slots[i] : null;
    this.tooltip.classList.toggle('hidden', !stack);
    if (!stack) return;
    setText(this.tooltip, describe(this.game.items.itemDef(stack.item), stack));
  }

  throwFromCursor(onlyOne) {
    if (!this.cursor) return;
    const n = onlyOne ? 1 : this.cursor.count;
    this.throwStack({ ...this.cursor, count: n });
    this.cursor = this.cursor.count > n ? { ...this.cursor, count: this.cursor.count - n } : null;
    this.refresh();
  }

  throwStack(stack) {
    const dir = this.game.camera.getWorldDirection(lookDir);
    const origin = this.game.player.eye().addScaledVector(dir, THROW_REACH);
    const velocity = dir.clone().multiplyScalar(THROW_SPEED);
    velocity.y += THROW_LIFT;
    this.game.drops.spawn(stack.item, stack.count, origin, velocity, {
      durability: stack.durability,
      pickupDelay: THROW_PICKUP_DELAY,
    });
  }
}
