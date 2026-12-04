// What breaking a block or killing a mob yields. Pure tables + rolls, shared by the game and tools/items_check.mjs.
import { BLOCKS, BLOCK } from '../blocks/registry.js';

// Extra chance drops on top of the registry's `drops` (leaves give apples, grass gives straw and berries).
export const BLOCK_BONUS = {
  [BLOCK.OAK_LEAVES]: [{ item: 'apple', chance: 0.06 }, { item: 'stick', chance: 0.08 }],
  [BLOCK.PINE_NEEDLES]: [{ item: 'stick', chance: 0.08 }],
  [BLOCK.TALL_GRASS]: [{ item: 'straw', chance: 0.4 }, { item: 'berries', chance: 0.05 }],
};

// Per mob kind: each entry rolls `chance` (default 1), then a count in min..max.
export const MOB_LOOT = {
  undead: [{ item: 'bone', min: 1, max: 2 }, { item: 'iron_ingot', min: 1, max: 1, chance: 0.04 }],
  crawler: [{ item: 'raw_haunch', min: 0, max: 1 }, { item: 'sinew', min: 0, max: 2 }],
  deer: [{ item: 'raw_haunch', min: 1, max: 3 }, { item: 'sinew', min: 1, max: 2 }, { item: 'bone', min: 0, max: 1 }],
  dragon: [{ item: 'dragon_scale', min: 6, max: 10 }, { item: 'gem', min: 2, max: 2 }],
};

// The block's own drop (registry `drops`, 0 = nothing) plus any bonus rolls, as [{item, count}].
export function blockDrops(blockId, rand = Math.random) {
  const out = [];
  const base = BLOCKS[blockId]?.drops;
  if (base) out.push({ item: base, count: 1 });
  for (const bonus of BLOCK_BONUS[blockId] ?? []) {
    if (rand() < bonus.chance) out.push({ item: bonus.item, count: 1 });
  }
  return out;
}

export function mobDrops(kind, rand = Math.random) {
  const out = [];
  for (const entry of MOB_LOOT[kind] ?? []) {
    if (rand() >= (entry.chance ?? 1)) continue;
    const count = entry.min + Math.floor(rand() * (entry.max - entry.min + 1));
    if (count > 0) out.push({ item: entry.item, count });
  }
  return out;
}
