// The sound catalog. Each entry is one of:
//   samples: CC0 recordings in public/sfx (see its README), picked at random per play
//   synth:   a recipe (sr, rng) -> Float32Array, pre-rendered `variants` times
//   layers:  other entries played together, each with its own rate and volume
// volume: mix level; rate: base playback rate; jitter: random +- rate per play; ref: distance (m) at which
// a positional sound is at full level; priority: who wins when voices run out (ambient 0 .. boss 3);
// bus: 'sfx' (world, muffled under water, reverbed in caves) or 'ui'.
import { BLOCKS, BLOCK } from '../blocks/registry.js';
import * as foley from './synth/foley.js';
import * as beast from './synth/creatures.js';
import * as nature from './synth/nature.js';

export const DEFAULTS = { volume: 1, rate: 1, jitter: 0.06, ref: 5, priority: 1, bus: 'sfx', variants: 3 };

const files = (base, count) => Array.from({ length: count }, (_, i) => `${base}_${i}`);
const debris = (kind) => (sr, rng) => foley.debris(sr, rng, kind);

const FAMILIES = ['stone', 'dirt', 'wood', 'leaves', 'glass'];
// Generic names the caller resolves by block: 'dig' -> dig_stone etc.
const BY_MATERIAL = new Set(['dig', 'break', 'place']);
const GLASSY = new Set([BLOCK.GLASS, BLOCK.ICE]);
const STRAWY = new Set([BLOCK.THATCH, BLOCK.HAY_BALE]);

export function materialFamily(id) {
  const block = BLOCKS[id];
  if (!block) return 'stone';
  if (GLASSY.has(id)) return 'glass';
  if (block.sway || STRAWY.has(id) || block.shape === 'cross') return 'leaves';
  if (block.tool === 'axe' || block.shape === 'torch') return 'wood';
  if (block.tool === 'shovel') return 'dirt';
  return 'stone';
}

export function resolveName(name, block) {
  return BY_MATERIAL.has(name) ? `${name}_${materialFamily(block)}` : name;
}

export const SOUNDS = {
  dig_stone: { samples: files('dig_stone', 4), volume: 0.7 },
  dig_dirt: { samples: files('dig_dirt', 3), volume: 0.9, rate: 0.8 },
  dig_wood: { samples: files('dig_wood', 3), volume: 0.75 },
  dig_glass: { samples: files('dig_glass', 3), volume: 0.45 },
  dig_leaves: { synth: debris('rustle'), volume: 0.45 },
  thump: { synth: (sr, rng) => foley.thump(sr, rng), volume: 0.5 },

  step_stone: { samples: files('step_stone', 4), volume: 0.45 },
  step_sand: { samples: files('step_sand', 4), volume: 0.45 },
  step_gravel: { samples: files('step_sand', 4), volume: 0.5, rate: 1.2 },
  step_dirt: { samples: files('step_sand', 4), volume: 0.4, rate: 0.8 },
  step_grass: { samples: files('step_grass', 4), volume: 0.4 },
  step_snow: { samples: files('step_snow', 3), volume: 0.45 },
  step_wood: { samples: files('step_wood', 4), volume: 0.45 },

  swing: { synth: foley.swing, volume: 0.35, jitter: 0.1 },
  hit: { samples: files('hit', 3), volume: 0.8, priority: 2 },
  hurt: { synth: beast.grunt, volume: 0.7, priority: 2, jitter: 0.04 },
  bow_draw: { synth: foley.bowDraw, volume: 0.4, variants: 2 },
  bow: { synth: foley.bowRelease, volume: 0.7 },
  arrow_hit: { synth: foley.arrowHit, volume: 0.7, ref: 6 },
  eat: { synth: foley.eat, volume: 0.6, variants: 2 },
  pickup: { synth: foley.pickup, volume: 0.35, jitter: 0.12 },
  craft: { synth: foley.craft, volume: 0.6, variants: 2, bus: 'ui' },
  click: { synth: foley.click, volume: 0.25, bus: 'ui', priority: 3 },
  splash: { synth: foley.splash, volume: 0.8, ref: 6 },
  body_fall: { synth: foley.bodyFall, volume: 0.7, ref: 8 },

  undead_groan: { synth: beast.undeadGroan, volume: 0.8, ref: 7, variants: 4, jitter: 0.08 },
  crawler_screech: { synth: beast.crawlerScreech, volume: 0.7, ref: 7, priority: 2 },
  crawler_chitter: { synth: beast.crawlerChitter, volume: 0.5, ref: 4 },
  deer: { synth: beast.deerSnort, volume: 0.6, ref: 8 },
  deer_bleat: { synth: beast.deerBleat, volume: 0.6, ref: 8 },
  wolf_growl: { synth: beast.wolfGrowl, volume: 0.75, ref: 7 },
  dragon_roar: { synth: beast.dragonRoar, volume: 1, ref: 40, priority: 3, variants: 2, jitter: 0.05 },
  dragon_growl: { synth: (sr, rng) => beast.dragonRoar(sr, rng, 1.2), volume: 0.9, ref: 30, priority: 3, variants: 2 },
  fire_breath: { synth: beast.fireBreath, volume: 0.9, ref: 20, priority: 3, variants: 2 },
  fireball: { synth: beast.fireballWhoosh, volume: 0.7, ref: 12, priority: 2 },
  explosion: { synth: beast.explosion, volume: 1, ref: 18, priority: 3, variants: 2 },

  bird: { synth: nature.birdSong, volume: 0.25, ref: 10, priority: 0, variants: 6, jitter: 0.04 },
  cricket: { synth: nature.cricket, volume: 0.12, ref: 6, priority: 0, variants: 3, jitter: 0.03 },
  owl: { synth: nature.owl, volume: 0.3, ref: 15, priority: 0, variants: 2 },
  tree_creak: { synth: nature.treeCreak, volume: 0.2, ref: 10, priority: 0 },
  drip: { synth: foley.drip, volume: 0.35, ref: 4, priority: 0, variants: 4, jitter: 0.15 },
};

// Breaking plays the hit plus the material's debris; placing is a softer, lower hit with a thud.
for (const family of FAMILIES) {
  SOUNDS[`debris_${family}`] = { synth: debris(family), volume: 0.6 };
  SOUNDS[`break_${family}`] = { layers: [{ name: `dig_${family}`, rate: 0.85 }, { name: `debris_${family}` }] };
  SOUNDS[`place_${family}`] = {
    layers: [{ name: `dig_${family}`, rate: 0.75, volume: 0.6 }, { name: 'thump', volume: 0.6 }],
  };
}
