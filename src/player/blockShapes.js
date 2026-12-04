// The visible shape of a stored cell as block-local boxes [x0, y0, z0, x1, y1, z1], for the selection
// outline, the crack overlay and placement overlap tests. Mirrors what the mesher draws.
import { BLOCKS } from '../blocks/registry.js';
import { blockId, blockState } from '../world/constants.js';
import { collisionBoxes } from './shapes.js';

const SLAB_TOP_BIT = 1;
const FULL = [[0, 0, 0, 1, 1, 1]];
const PLANT = [[0.15, 0, 0.15, 0.85, 0.75, 0.85]];
const FLOOR_TORCH = [[7 / 16, 0, 7 / 16, 9 / 16, 10 / 16, 9 / 16]];
// Wall side 1..4 (wall on -x, +x, -z, +z), as the mesher's torch and vine.
const WALL_DIRS = [null, [-1, 0], [1, 0], [0, -1], [0, 1]];
const VINE_DEPTH = 1 / 16;
// The leaning wall torch: base near the wall, lifted, head toward the cell centre.
const WALL_TORCH_NEAR = 0.5 + 0.42 + 1 / 16;
const WALL_TORCH_FAR = 0.5 + 0.2 - 1 / 16;
const WALL_TORCH_Y = [0.2, 0.2 + 10 / 16];
const TORCH_HALF = 1 / 16;

const cache = new Map();

// Box spanning [lo, hi] along the wall axis and the given cross-axis range, for a wall at side `dir`.
function wallBox(dir, near, far, y0, y1, half) {
  const [wx, wz] = dir;
  const span = (w) => (w < 0 ? [1 - near, 1 - far] : [far, near]);
  const [x0, x1] = wx ? span(wx) : [0.5 - half, 0.5 + half];
  const [z0, z1] = wz ? span(wz) : [0.5 - half, 0.5 + half];
  return [x0, y0, z0, x1, y1, z1];
}

function compute(raw) {
  const block = BLOCKS[blockId(raw)];
  const state = blockState(raw);
  switch (block?.shape) {
    case 'cube':
      return FULL;
    case 'stairs':
      return collisionBoxes(raw);
    case 'slab':
      return [state & SLAB_TOP_BIT ? [0, 0.5, 0, 1, 1, 1] : [0, 0, 0, 1, 0.5, 1]];
    case 'cross':
      return PLANT;
    case 'torch': {
      const dir = WALL_DIRS[state];
      return dir ? [wallBox(dir, WALL_TORCH_NEAR, WALL_TORCH_FAR, WALL_TORCH_Y[0], WALL_TORCH_Y[1], TORCH_HALF)] : FLOOR_TORCH;
    }
    case 'vine': {
      const dir = WALL_DIRS[state] ?? WALL_DIRS[1];
      return [wallBox(dir, 1, 1 - VINE_DEPTH, 0, 1, 0.5)];
    }
    default:
      return [];
  }
}

export function shapeBoxes(raw) {
  let boxes = cache.get(raw);
  if (!boxes) {
    boxes = compute(raw);
    cache.set(raw, boxes);
  }
  return boxes;
}

// The offset to the block a torch, plant or ivy rests on, or null for blocks that stand by themselves.
export function supportOffset(raw) {
  const shape = BLOCKS[blockId(raw)]?.shape;
  if (shape === 'cross') return [0, -1, 0];
  if (shape !== 'torch' && shape !== 'vine') return null;
  // Ivy with no side stored hangs on -x, as the mesher draws it.
  const dir = WALL_DIRS[blockState(raw)] ?? (shape === 'vine' ? WALL_DIRS[1] : null);
  return dir ? [dir[0], 0, dir[1]] : [0, -1, 0];
}

// True when any box of `raw` placed at cell (x, y, z) overlaps the world-space AABB.
export function cellOverlaps(raw, x, y, z, min, max) {
  for (const b of shapeBoxes(raw)) {
    if (x + b[0] < max.x && x + b[3] > min.x && y + b[1] < max.y && y + b[4] > min.y && z + b[2] < max.z && z + b[5] > min.z) {
      return true;
    }
  }
  return false;
}
