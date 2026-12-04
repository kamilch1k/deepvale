// Every item in the game. Block items are keyed by their numeric block id, everything else by a string id.
// Tools: {kind: 'pick'|'axe'|'shovel'|'sword'|'bow', tier 1 wood .. 4 gem, speed, damage, durability}.
import { BLOCKS } from '../blocks/registry.js';
import { blockDrops, mobDrops } from './loot.js';
import { iconFor, loadIconSources } from './icons.js';

export const STACK = 64;
export const TOOL_STACK = 1;
export const FOOD_STACK = 16;

export const TIERS = [
  { key: 'wood', name: 'Wooden', tier: 1, speed: 2, durability: 60, swordDamage: 4 },
  { key: 'stone', name: 'Stone', tier: 2, speed: 4, durability: 130, swordDamage: 5 },
  { key: 'iron', name: 'Iron', tier: 3, speed: 6, durability: 250, swordDamage: 6 },
  { key: 'gem', name: 'Sky Gem', tier: 4, speed: 9, durability: 1500, swordDamage: 8 },
];

export const TOOL_KINDS = [
  { kind: 'pick', name: 'Pickaxe' },
  { kind: 'axe', name: 'Axe' },
  { kind: 'shovel', name: 'Shovel' },
  { kind: 'sword', name: 'Sword' },
];

const BOW_DURABILITY = 380;
// Damage of an arrow loosed at full draw; interact scales it by draw time.
const ARROW_DAMAGE = 7;
const DRAGONBANE = { damage: 14, durability: 3000 };

const MATERIALS = {
  stick: 'Stick',
  coal: 'Coal',
  flint: 'Flint',
  iron_ingot: 'Iron Ingot',
  gold_ingot: 'Gold Ingot',
  gem: 'Sky Gem',
  bone: 'Bone',
  sinew: 'Sinew',
  dragon_scale: 'Dragon Scale',
  straw: 'Straw',
};

const FOODS = {
  apple: { name: 'Apple', food: 4 },
  berries: { name: 'Wild Berries', food: 2 },
  raw_haunch: { name: 'Raw Haunch', food: 3 },
  cooked_haunch: { name: 'Roast Haunch', food: 8 },
};

function buildItems() {
  const items = {};
  for (const b of BLOCKS) {
    if (b.id === 0 || b.shape === 'liquid') continue;
    items[b.id] = { id: b.id, kind: 'block', name: b.name, block: b.id, stack: STACK };
  }
  for (const [id, name] of Object.entries(MATERIALS)) items[id] = { id, kind: 'material', name, stack: STACK };
  for (const [id, f] of Object.entries(FOODS)) items[id] = { id, kind: 'food', name: f.name, food: f.food, stack: FOOD_STACK };
  for (const t of TIERS) {
    for (const k of TOOL_KINDS) {
      const id = `${t.key}_${k.kind}`;
      items[id] = {
        id,
        kind: k.kind,
        name: `${t.name} ${k.name}`,
        tier: t.tier,
        speed: k.kind === 'sword' ? 1 : t.speed,
        damage: k.kind === 'sword' ? t.swordDamage : t.tier + 1,
        durability: t.durability,
        stack: TOOL_STACK,
      };
    }
  }
  items.dragonbane = {
    id: 'dragonbane', kind: 'sword', name: 'Dragonbane', tier: 4, speed: 1, ...DRAGONBANE, stack: TOOL_STACK,
  };
  items.bow = {
    id: 'bow', kind: 'bow', name: 'Bow', tier: 0, speed: 1, damage: 1, arrowDamage: ARROW_DAMAGE,
    durability: BOW_DURABILITY, stack: TOOL_STACK,
  };
  items.arrow = { id: 'arrow', kind: 'ammo', name: 'Arrow', stack: STACK };
  return items;
}

export const ITEMS = buildItems();

export const isBlock = (item) => typeof item === 'number';

export function itemDef(item) {
  const def = ITEMS[item];
  if (!def) throw new Error(`items: unknown item "${item}"`);
  return def;
}

// The item that places this block (the block id itself), or null for air and liquids.
export const itemFor = (blockId) => (ITEMS[blockId] ? blockId : null);
export const itemName = (item) => itemDef(item).name;
export const stackSize = (item) => itemDef(item).stack;
// Tools and the bow wear out: their stacks carry `durability`.
export const hasDurability = (item) => itemDef(item).durability !== undefined;

// Every item id, blocks first in registry order, for the creative palette.
export function creativeList() {
  return Object.values(ITEMS).map((d) => d.id);
}

// Accepts the module as game.items, or `new Items(game)` with an async load() that prepares the icons.
export class Items {
  constructor(game) {
    this.game = game;
    this.ITEMS = ITEMS;
  }

  // Draws every icon once from the block albedo images; await before the UI asks for icons.
  async load() {
    await loadIconSources(this.game.textures.layers);
  }
}

Object.assign(Items.prototype, {
  itemDef, itemFor, itemName, isBlock, stackSize, hasDurability, creativeList, iconFor, blockDrops, mobDrops,
});
