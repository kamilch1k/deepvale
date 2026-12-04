// Every recipe: {id, out, count, needs: {item: n}, station: null (hand) | 'workbench' | 'forge', inputs}.
// `needs` keys are strings (object keys), so `inputs` holds the same list as [item, n] with block ids as numbers.
import { BLOCK } from '../blocks/registry.js';
import { TIERS, TOOL_KINDS } from './items.js';

const WB = 'workbench';
const FORGE = 'forge';

// Head material and how much of it each tool takes, plus sticks for the haft.
const TIER_MATERIAL = { wood: BLOCK.PLANKS, stone: BLOCK.COBBLESTONE, iron: 'iron_ingot', gem: 'gem' };
const TOOL_COST = {
  pick: { head: 3, sticks: 2 },
  axe: { head: 3, sticks: 2 },
  shovel: { head: 1, sticks: 2 },
  sword: { head: 2, sticks: 1 },
};

const r = (out, count, needs, station = null) => ({ out, count, needs, station });

function toolRecipes() {
  const list = [];
  for (const t of TIERS) {
    for (const { kind } of TOOL_KINDS) {
      const cost = TOOL_COST[kind];
      list.push(r(`${t.key}_${kind}`, 1, { [TIER_MATERIAL[t.key]]: cost.head, stick: cost.sticks }, WB));
    }
  }
  return list;
}

const HAND = [
  r(BLOCK.PLANKS, 4, { [BLOCK.OAK_LOG]: 1 }),
  r(BLOCK.PLANKS, 4, { [BLOCK.PINE_LOG]: 1 }),
  r('stick', 4, { [BLOCK.PLANKS]: 2 }),
  r(BLOCK.WORKBENCH, 1, { [BLOCK.PLANKS]: 4 }),
  r(BLOCK.TORCH, 4, { stick: 1, coal: 1 }),
  // Sifting gravel turns up flint nodules.
  r('flint', 1, { [BLOCK.GRAVEL]: 3 }),
];

const WORKBENCH = [
  ...toolRecipes(),
  r('bow', 1, { stick: 3, sinew: 3 }, WB),
  r('arrow', 4, { stick: 1, flint: 1 }, WB),
  r('arrow', 2, { stick: 1, bone: 1 }, WB),
  r('dragonbane', 1, { dragon_scale: 6, gem: 2, iron_ingot: 2 }, WB),
  r(BLOCK.STONE_BRICKS, 4, { [BLOCK.STONE]: 4 }, WB),
  r(BLOCK.MOSSY_BRICKS, 4, { [BLOCK.STONE_BRICKS]: 4, [BLOCK.MOSSY_COBBLESTONE]: 1 }, WB),
  r(BLOCK.CASTLE_WALL, 4, { [BLOCK.STONE_BRICKS]: 2, [BLOCK.COBBLESTONE]: 2 }, WB),
  r(BLOCK.STONE_BRICK_SLAB, 6, { [BLOCK.STONE_BRICKS]: 3 }, WB),
  r(BLOCK.STONE_BRICK_STAIRS, 4, { [BLOCK.STONE_BRICKS]: 6 }, WB),
  r(BLOCK.PLANK_SLAB, 6, { [BLOCK.PLANKS]: 3 }, WB),
  r(BLOCK.PLANK_STAIRS, 4, { [BLOCK.PLANKS]: 6 }, WB),
  r(BLOCK.COBBLESTONE_STAIRS, 4, { [BLOCK.COBBLESTONE]: 6 }, WB),
  r(BLOCK.SANDSTONE, 1, { [BLOCK.SAND]: 4 }, WB),
  r(BLOCK.PLASTER, 4, { [BLOCK.SAND]: 2, [BLOCK.STONE]: 2 }, WB),
  // Planks charred and oiled with coal.
  r(BLOCK.DARK_TIMBER, 4, { [BLOCK.PLANKS]: 4, coal: 1 }, WB),
  r(BLOCK.HAY_BALE, 1, { straw: 9 }, WB),
  r(BLOCK.THATCH, 4, { [BLOCK.HAY_BALE]: 1 }, WB),
  r(BLOCK.FORGE, 1, { [BLOCK.COBBLESTONE]: 8 }, WB),
  r(BLOCK.CHEST, 1, { [BLOCK.PLANKS]: 8 }, WB),
  r(BLOCK.IRON_BLOCK, 1, { iron_ingot: 9 }, WB),
  r('iron_ingot', 9, { [BLOCK.IRON_BLOCK]: 1 }, WB),
];

const FORGE_RECIPES = [
  r('iron_ingot', 1, { [BLOCK.IRON_ORE]: 1, coal: 1 }, FORGE),
  r('gold_ingot', 1, { [BLOCK.GOLD_ORE]: 1, coal: 1 }, FORGE),
  r(BLOCK.GLASS, 1, { [BLOCK.SAND]: 1 }, FORGE),
  r(BLOCK.STONE, 1, { [BLOCK.COBBLESTONE]: 1 }, FORGE),
  // Fired mud makes roof tiles.
  r(BLOCK.ROOF_TILES, 4, { [BLOCK.MUD]: 4 }, FORGE),
  r('cooked_haunch', 1, { raw_haunch: 1 }, FORGE),
];

const itemKey = (key) => (/^\d+$/.test(key) ? Number(key) : key);

export const RECIPES = [...HAND, ...WORKBENCH, ...FORGE_RECIPES].map((recipe, id) => ({
  ...recipe,
  id,
  inputs: Object.entries(recipe.needs).map(([item, n]) => [itemKey(item), n]),
}));
