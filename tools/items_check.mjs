// Items check without a browser: item table against the contract, inventory stacking, recipe consistency
// (every ingredient obtainable from the world, mobs or another recipe) and crafting bookkeeping.
// Usage: node tools/items_check.mjs   (exit code 1 on any failure)
import fs from 'node:fs';
import { BLOCKS, BLOCK } from '../src/blocks/registry.js';
import { Events } from '../src/core/events.js';
import { ITEMS, itemName, stackSize, TIERS, TOOL_KINDS } from '../src/items/items.js';
import { Inventory, SLOT_COUNT } from '../src/items/inventory.js';
import { Crafting, RECIPES } from '../src/items/crafting.js';
import { BLOCK_BONUS, MOB_LOOT, blockDrops, mobDrops } from '../src/items/loot.js';

// Sources whose BLOCK.X references are the blocks the world generates.
const WORLD_SOURCES = ['generator', 'structures', 'trees'].map((f) => `src/world/${f}.js`);
const CONTRACT_ITEMS = [
  'stick', 'coal', 'flint', 'iron_ingot', 'gold_ingot', 'gem', 'bone', 'sinew', 'dragon_scale',
  ...TIERS.flatMap((t) => TOOL_KINDS.map((k) => `${t.key}_${k.kind}`)),
  'bow', 'arrow', 'dragonbane', 'apple', 'raw_haunch', 'cooked_haunch', 'berries',
];
const CONTRACT_SPEED = { 1: 2, 2: 4, 3: 6, 4: 9 };
const CONTRACT_DURABILITY = { 1: 60, 2: 130, 3: 250, 4: 1500 };
const CONTRACT_SWORD = { 1: 4, 2: 5, 3: 6, 4: 8 };

let failures = 0;
const check = (ok, message) => {
  if (!ok) {
    failures++;
    console.log(`FAIL ${message}`);
  }
};
const label = (item) => (ITEMS[item] ? itemName(item) : `"${item}"`);

function checkTable() {
  for (const id of CONTRACT_ITEMS) check(ITEMS[id], `contract item ${id} missing`);
  for (const def of Object.values(ITEMS)) {
    if (def.kind === 'pick' || def.kind === 'axe' || def.kind === 'shovel') {
      check(def.speed === CONTRACT_SPEED[def.tier], `${def.id} speed ${def.speed}`);
      check(def.damage === def.tier + 1, `${def.id} damage ${def.damage}`);
    }
    if (def.kind === 'sword' && def.id !== 'dragonbane') check(def.damage === CONTRACT_SWORD[def.tier], `${def.id} damage`);
    if (def.tier && def.id !== 'dragonbane') check(def.durability === CONTRACT_DURABILITY[def.tier], `${def.id} durability`);
    const expected = def.durability ? 1 : def.kind === 'food' ? 16 : 64;
    check(def.stack === expected, `${def.id} stack ${def.stack}`);
  }
  check(ITEMS.dragonbane.damage === 14, 'dragonbane damage');
  check(ITEMS.bow.durability === 380, 'bow durability');
  for (const b of BLOCKS) {
    if (typeof b.drops === 'string') check(ITEMS[b.drops], `${b.name} drops unknown item ${b.drops}`);
  }
}

function newGame(creative = false) {
  const game = { events: new Events(), creative };
  game.inventory = new Inventory(game);
  return game;
}

function checkInventory() {
  const game = newGame();
  const inv = game.inventory;
  let changes = 0;
  game.events.on('inventory:changed', () => changes++);
  check(inv.slots.every((s) => s === null), 'survival starts empty');
  check(inv.add(BLOCK.DIRT, 100) === 0, 'add 100 dirt fits');
  check(inv.slots[0].count === 64 && inv.slots[1].count === 36, 'dirt stacks 64 + 36 in the hotbar');
  check(inv.add('iron_pick', 2) === 0 && inv.count('iron_pick') === 2, 'two picks');
  check(inv.slots[2].durability === 250 && inv.slots[3].count === 1, 'tools do not stack and carry durability');
  check(inv.add('apple', 20) === 0 && inv.slots[4].count === 16 && inv.slots[5].count === 4, 'food stacks to 16');
  check(inv.remove(BLOCK.DIRT, 50) && inv.count(BLOCK.DIRT) === 50, 'remove 50 dirt');
  check(!inv.remove(BLOCK.DIRT, 51) && inv.count(BLOCK.DIRT) === 50, 'remove too many is refused untouched');
  check(changes > 0, 'inventory:changed emitted');

  inv.selected = 2;
  check(!inv.damageHeld(249) && inv.held().durability === 1, 'tool wears');
  check(inv.damageHeld(1) && inv.slots[2] === null, 'tool breaks at 0');

  inv.moveSlot(4, 5);
  check(inv.slots[4].count === 4 && inv.slots[5].count === 16, 'move onto a full stack moves nothing');
  inv.moveSlot(5, 4);
  check(inv.slots[4].count === 16 && inv.slots[5].count === 4, 'move merges up to the stack size');
  inv.splitSlot(4, 10);
  check(inv.slots[4].count === 8 && inv.slots[10].count === 8, 'split moves half');
  inv.moveSlot(10, 0);
  check(inv.slots[0].item === 'apple' && inv.slots[10].item === BLOCK.DIRT, 'move onto another item swaps');
  inv.swap(0, 10);
  check(inv.slots[0].item === BLOCK.DIRT, 'swap');

  const full = newGame().inventory;
  check(full.add(BLOCK.STONE, 64 * SLOT_COUNT + 5) === 5, 'overflow returns leftover');
  check(full.room(BLOCK.STONE) === 0 && full.room('stick') === 0, 'room is 0 when full');

  const restored = newGame().inventory;
  restored.load(JSON.parse(JSON.stringify(inv.serialize())));
  check(JSON.stringify(restored.slots) === JSON.stringify(inv.slots), 'serialize/load round trip');

  const creative = newGame(true).inventory;
  check(creative.slots.every(Boolean), 'creative kit fills every slot');
  check(creative.count('gem_pick') === 1 && creative.count(BLOCK.TORCH) === 64, 'creative kit has tools and blocks');
  check(new Set(creative.slots.map((s) => s.item)).size === SLOT_COUNT, 'creative kit has no repeated items');
  const castleSet = [BLOCK.CASTLE_WALL, BLOCK.STONE_BRICK_STAIRS, BLOCK.PLANK_SLAB, BLOCK.ROOF_TILES, BLOCK.THATCH, BLOCK.FORGE];
  check(castleSet.every((id) => creative.count(id) > 0), 'creative kit carries the castle-building blocks');
}

// Items a survival player can get: world blocks' drops, mob loot, then recipes until nothing new appears.
function obtainable() {
  const natural = new Set();
  for (const file of WORLD_SOURCES) {
    for (const [, name] of fs.readFileSync(file, 'utf8').matchAll(/BLOCK\.([A-Z0-9_]+)/g)) natural.add(BLOCK[name]);
  }
  const have = new Set();
  for (const id of natural) {
    if (BLOCKS[id].drops) have.add(BLOCKS[id].drops);
    for (const bonus of BLOCK_BONUS[id] ?? []) have.add(bonus.item);
  }
  for (const list of Object.values(MOB_LOOT)) for (const e of list) if (e.max > 0) have.add(e.item);
  let grew = true;
  while (grew) {
    grew = false;
    for (const r of RECIPES) {
      if (have.has(r.out) || !r.inputs.every(([item]) => have.has(item))) continue;
      have.add(r.out);
      grew = true;
    }
  }
  return have;
}

function checkLootRolls() {
  const lucky = () => 0;
  const unlucky = () => 0.999;
  const sum = (drops, item) => drops.filter((d) => d.item === item).reduce((n, d) => n + d.count, 0);
  check(sum(mobDrops('dragon', unlucky), 'dragon_scale') === 10 && sum(mobDrops('dragon', lucky), 'dragon_scale') === 6,
    'dragon drops 6-10 scales');
  check(sum(mobDrops('dragon', lucky), 'gem') === 2, 'dragon drops 2 gems');
  check(sum(blockDrops(BLOCK.OAK_LEAVES, lucky), 'apple') === 1, 'leaves can drop an apple');
  check(blockDrops(BLOCK.OAK_LEAVES, unlucky).length === 0, 'leaves drop nothing by default');
  check(sum(blockDrops(BLOCK.STONE, lucky), BLOCK.COBBLESTONE) === 1, 'stone drops cobblestone');
  check(sum(blockDrops(BLOCK.COAL_ORE, lucky), 'coal') === 1, 'coal ore drops coal');
}

function checkRecipes() {
  for (const r of RECIPES) {
    check(ITEMS[r.out], `recipe ${r.id} makes unknown ${r.out}`);
    check(r.count > 0 && r.count <= stackSize(r.out), `recipe ${r.id} count ${r.count}`);
    check([null, 'workbench', 'forge'].includes(r.station), `recipe ${r.id} station ${r.station}`);
    for (const [item, n] of r.inputs) check(ITEMS[item] && n > 0, `recipe ${r.id} needs unknown ${item}`);
  }
  for (const list of [...Object.values(BLOCK_BONUS), ...Object.values(MOB_LOOT)]) {
    for (const e of list) check(ITEMS[e.item], `loot item ${e.item} unknown`);
  }
  const have = obtainable();
  for (const r of RECIPES) {
    for (const [item] of r.inputs) check(have.has(item), `recipe for ${label(r.out)} needs unobtainable ${label(item)}`);
  }
  for (const id of CONTRACT_ITEMS) check(have.has(id), `contract item ${id} is not obtainable in survival`);
  const creativeOnly = Object.keys(ITEMS).map((k) => ITEMS[k].id).filter((id) => !have.has(id));
  console.log(`creative-only items: ${creativeOnly.map(label).join(', ')}`);
}

function checkCrafting() {
  const game = newGame();
  const crafting = new Crafting(game);
  const crafted = [];
  game.events.on('craft', ({ recipe }) => crafted.push(recipe));
  const inv = game.inventory;
  inv.add(BLOCK.OAK_LOG, 3);
  const planks = RECIPES.find((r) => r.out === BLOCK.PLANKS && r.needs[BLOCK.OAK_LOG]);
  const hand = crafting.available(null);
  check(hand.every((a) => a.recipe.station === null), 'hand shows only hand recipes');
  check(hand.find((a) => a.recipe === planks)?.times === 3, 'three logs make planks three times');
  check(crafting.craft(planks, 2) && inv.count(BLOCK.OAK_LOG) === 1 && inv.count(BLOCK.PLANKS) === 8, 'craft x2');
  check(crafted.length === 1 && crafted[0] === planks, 'craft event');
  const pick = RECIPES.find((r) => r.out === 'wood_pick');
  check(!crafting.available(null).some((a) => a.recipe === pick), 'pick needs a workbench');
  check(!crafting.available('workbench').find((a) => a.recipe === pick).canCraft, 'no sticks, no pick');
  check(!crafting.craft(pick) && inv.count(BLOCK.PLANKS) === 8, 'failed craft consumes nothing');
  crafting.craft(RECIPES.find((r) => r.out === 'stick'));
  check(crafting.craft(pick) && inv.count('wood_pick') === 1 && inv.count(BLOCK.PLANKS) === 3 && inv.count('stick') === 2,
    'wooden pickaxe costs 3 planks + 2 sticks');
  check(crafting.available(['workbench', 'forge']).some((a) => a.recipe.station === 'forge'), 'station lists combine');
}

checkTable();
checkInventory();
checkLootRolls();
checkRecipes();
checkCrafting();
console.log(`${Object.keys(ITEMS).length} items, ${RECIPES.length} recipes: ${failures ? `${failures} FAILED` : 'all checks passed'}`);
process.exit(failures ? 1 : 0);
