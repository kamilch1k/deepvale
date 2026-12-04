// The player's 36 slots (0..8 hotbar) of {item, count, durability?} or null. Emits inventory:changed.
import * as THREE from 'three';
import { ITEMS, itemDef, stackSize, hasDurability } from './items.js';
import { BLOCK } from '../blocks/registry.js';

export const SLOT_COUNT = 36;
export const HOTBAR_SIZE = 9;

const DIGIT_KEYS = Array.from({ length: HOTBAR_SIZE }, (_, i) => `Digit${i + 1}`);
const THROW_KEY = 'KeyQ';
const THROW_SPEED = 6;
const THROW_LIFT = 2;
// Hand height a thrown stack leaves from, below the eye.
const THROW_DROP = 0.3;
const THROW_REACH = 0.4;
// Seconds before the thrower can pick a thrown stack up again.
const THROW_PICKUP_DELAY = 1.5;

// Creative pack: tools and the building set first; the rest of the slots take the remaining blocks in id order,
// and the creative palette (items.creativeList()) has everything.
const CREATIVE_HOTBAR = [
  'gem_pick', 'gem_axe', 'gem_shovel', 'dragonbane', 'bow',
  BLOCK.TORCH, BLOCK.STONE_BRICKS, BLOCK.PLANKS, BLOCK.GLASS,
];
const CREATIVE_PACK = [
  'arrow', 'cooked_haunch',
  BLOCK.CASTLE_WALL, BLOCK.STONE_BRICK_STAIRS, BLOCK.STONE_BRICK_SLAB, BLOCK.MOSSY_BRICKS,
  BLOCK.COBBLESTONE, BLOCK.COBBLESTONE_STAIRS, BLOCK.MOSSY_COBBLESTONE, BLOCK.PLANK_STAIRS, BLOCK.PLANK_SLAB,
  BLOCK.DARK_TIMBER, BLOCK.PLASTER, BLOCK.ROOF_TILES, BLOCK.THATCH, BLOCK.HAY_BALE, BLOCK.OAK_LOG,
  BLOCK.PINE_LOG, BLOCK.SANDSTONE, BLOCK.IRON_BLOCK, BLOCK.WORKBENCH, BLOCK.FORGE, BLOCK.CHEST,
  BLOCK.STONE, BLOCK.DIRT, BLOCK.GRASS, BLOCK.SAND,
];

// Tools always carry durability: a fresh one when none is given.
const newStack = (item, count, durability) => {
  const s = { item, count };
  if (hasDurability(item)) s.durability = durability ?? itemDef(item).durability;
  return s;
};

const stacksWith = (s, item) => s.item === item && s.durability === undefined && stackSize(item) > 1;

export class Inventory {
  constructor(game) {
    this.game = game;
    this.slots = new Array(SLOT_COUNT).fill(null);
    this.selected = 0;
    if (game.creative) this.fillCreative();
  }

  changed() {
    this.game.events.emit('inventory:changed');
  }

  held() {
    return this.slots[this.selected];
  }

  select(i) {
    const next = ((i % HOTBAR_SIZE) + HOTBAR_SIZE) % HOTBAR_SIZE;
    if (next === this.selected) return;
    this.selected = next;
    this.changed();
  }

  // Hotbar keys 1-9, the mouse wheel and Q (throw one, Ctrl+Q the stack) while playing.
  update() {
    const input = this.game.input;
    if (this.game.ui?.isOpen() || !input.locked) return;
    for (let i = 0; i < HOTBAR_SIZE; i++) {
      if (input.pressed(DIGIT_KEYS[i])) this.select(i);
    }
    if (input.wheel) this.select(this.selected + Math.sign(input.wheel));
    if (input.pressed(THROW_KEY)) {
      const s = this.held();
      if (s) this.throwSlot(this.selected, input.isDown('ControlLeft') ? s.count : 1);
    }
  }

  // How many of `item` would fit right now.
  room(item) {
    const limit = stackSize(item);
    let free = 0;
    for (const s of this.slots) {
      if (!s) free += limit;
      else if (stacksWith(s, item)) free += limit - s.count;
    }
    return free;
  }

  // Tops up matching stacks, then fills empty slots, hotbar first. Returns what did not fit.
  add(item, count, durability) {
    let rest = count;
    for (const s of this.slots) {
      if (rest === 0) break;
      if (!s || !stacksWith(s, item)) continue;
      const moved = Math.min(rest, stackSize(item) - s.count);
      s.count += moved;
      rest -= moved;
    }
    for (let i = 0; i < SLOT_COUNT && rest > 0; i++) {
      if (this.slots[i]) continue;
      const moved = Math.min(rest, stackSize(item));
      this.slots[i] = newStack(item, moved, durability);
      rest -= moved;
    }
    if (rest !== count) this.changed();
    return rest;
  }

  count(item) {
    let n = 0;
    for (const s of this.slots) if (s?.item === item) n += s.count;
    return n;
  }

  // All or nothing; takes from storage before the hotbar.
  remove(item, count) {
    if (this.count(item) < count) return false;
    let rest = count;
    for (let i = SLOT_COUNT - 1; i >= 0 && rest > 0; i--) {
      const s = this.slots[i];
      if (s?.item !== item) continue;
      const taken = Math.min(rest, s.count);
      s.count -= taken;
      rest -= taken;
      if (s.count === 0) this.slots[i] = null;
    }
    this.changed();
    return true;
  }

  // Creative mode places and eats without using anything up.
  consumeHeld(n = 1) {
    const s = this.held();
    if (!s || this.game.creative) return;
    s.count -= n;
    if (s.count <= 0) this.slots[this.selected] = null;
    this.changed();
  }

  // Wears the held tool; returns true when it broke.
  damageHeld(n = 1) {
    const s = this.held();
    if (!s || s.durability === undefined || this.game.creative) return false;
    s.durability -= n;
    const broke = s.durability <= 0;
    if (broke) {
      this.slots[this.selected] = null;
      this.game.audio?.play('break');
      this.game.ui?.toast(`${itemDef(s.item).name} broke`);
    }
    this.changed();
    return broke;
  }

  swap(a, b) {
    [this.slots[a], this.slots[b]] = [this.slots[b], this.slots[a]];
    this.changed();
  }

  // Moves up to `count` (default all) from one slot onto another: merges, fills an empty slot, or swaps
  // whole stacks of different items.
  moveSlot(from, to, count) {
    const src = this.slots[from];
    if (!src || from === to) return;
    const amount = Math.min(count ?? src.count, src.count);
    const dst = this.slots[to];
    if (!dst) {
      this.slots[to] = { ...src, count: amount };
      src.count -= amount;
    } else if (stacksWith(dst, src.item)) {
      const moved = Math.min(amount, stackSize(src.item) - dst.count);
      dst.count += moved;
      src.count -= moved;
    } else if (amount === src.count) {
      this.slots[to] = src;
      this.slots[from] = dst;
      this.changed();
      return;
    }
    if (src.count === 0) this.slots[from] = null;
    this.changed();
  }

  // Moves the larger half of a stack onto `to`.
  splitSlot(from, to) {
    const src = this.slots[from];
    if (src) this.moveSlot(from, to, Math.ceil(src.count / 2));
  }

  // Throws `count` items from a slot into the world in front of the player.
  throwSlot(i, count) {
    const s = this.slots[i];
    const { player, drops } = this.game;
    if (!s || !drops) return;
    const n = Math.min(count, s.count);
    const dir = this.game.camera.getWorldDirection(new THREE.Vector3());
    const pos = player.eye().addScaledVector(dir, THROW_REACH);
    pos.y -= THROW_DROP;
    const vel = dir.multiplyScalar(THROW_SPEED);
    vel.y += THROW_LIFT;
    drops.spawn(s.item, n, pos, vel, { durability: s.durability, pickupDelay: THROW_PICKUP_DELAY });
    s.count -= n;
    if (s.count === 0) this.slots[i] = null;
    this.changed();
  }

  fillCreative() {
    const fill = [...CREATIVE_HOTBAR, ...CREATIVE_PACK];
    for (const def of Object.values(ITEMS)) {
      if (def.kind === 'block' && !fill.includes(def.id)) fill.push(def.id);
    }
    fill.slice(0, SLOT_COUNT).forEach((item, i) => {
      this.slots[i] = newStack(item, stackSize(item));
    });
  }

  serialize() {
    return { selected: this.selected, slots: this.slots.map((s) => (s ? { ...s } : null)) };
  }

  // Restores a saved inventory; stacks of items that no longer exist are dropped.
  load(data) {
    if (!data?.slots) return;
    this.slots = Array.from({ length: SLOT_COUNT }, (_, i) => {
      const s = data.slots[i];
      return s && ITEMS[s.item] && s.count > 0 ? newStack(s.item, s.count, s.durability) : null;
    });
    this.selected = data.selected ?? 0;
    this.changed();
  }
}

// save/snapshot.js restores through this name.
Inventory.prototype.deserialize = Inventory.prototype.load;
