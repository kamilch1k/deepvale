// Mining and melee rules (pure): break times, harvest tiers, swing timing, damage and wear.
// `def` is the held item's definition from items.js (or null for bare hands / non-tools).

const HARVEST_TIME = 1.5;
// A block whose tier the held tool cannot reach takes this long per hardness and drops nothing.
const NO_HARVEST_TIME = 5;
const SWING_COOLDOWN = 0.45;
const SWORD_COOLDOWN = 0.6;
const FIST_DAMAGE = 1;
// Swords and axes are made for hitting; other tools wear twice as fast on bodies.
const HIT_WEAR = { sword: 1, axe: 1 };
const OTHER_HIT_WEAR = 2;
const TOOL_KINDS = new Set(['pick', 'axe', 'shovel', 'sword']);

export const isTool = (def) => !!def && TOOL_KINDS.has(def.kind);

// The tier a held item mines `block` at: only the matching tool kind counts.
export function harvestTier(block, def) {
  return isTool(def) && def.kind === block.tool ? def.tier : 0;
}

export function canHarvest(block, def) {
  return block.tier <= harvestTier(block, def);
}

// Seconds to break `block`; 0 is instant, Infinity unbreakable.
export function mineTime(block, def) {
  if (!Number.isFinite(block.hardness)) return Infinity;
  if (block.hardness <= 0) return 0;
  const speed = isTool(def) && def.kind === block.tool ? def.speed : 1;
  return (block.hardness * (canHarvest(block, def) ? HARVEST_TIME : NO_HARVEST_TIME)) / speed;
}

export function digSound(block) {
  if (block.sway || block.tool === 'none') return 'dig_leaves';
  if (block.tool === 'axe') return 'dig_wood';
  if (block.tool === 'shovel') return 'dig_dirt';
  return 'dig_stone';
}

export function swingCooldown(def) {
  return def?.kind === 'sword' ? SWORD_COOLDOWN : SWING_COOLDOWN;
}

export function meleeDamage(def) {
  return isTool(def) ? def.damage : FIST_DAMAGE;
}

// Durability lost per block broken (instant-break blocks cost nothing) and per hit landed.
export function breakWear(block, def) {
  return isTool(def) && block.hardness > 0 ? 1 : 0;
}

export function hitWear(def) {
  return isTool(def) ? (HIT_WEAR[def.kind] ?? OTHER_HIT_WEAR) : 0;
}

// Which swing animation the view model plays for this item.
export function swingKind(def) {
  if (def?.kind === 'sword') return 'slash';
  return isTool(def) ? 'chop' : 'jab';
}
