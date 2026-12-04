// Where and how a held block goes when placed on a raycast hit (pure): the target cell, and the state
// from the clicked face and look direction (stairs facing, log axis, slab half, torch / ivy wall side).
import { BLOCKS, BLOCK } from '../blocks/registry.js';
import { HEIGHT } from '../world/constants.js';

const STAIRS_UPSIDE_DOWN = 4;
const SLAB_TOP = 1;
const LOGS = new Set([BLOCK.OAK_LOG, BLOCK.PINE_LOG]);
const PLANT_SOIL = new Set([BLOCK.GRASS, BLOCK.DIRT, BLOCK.MUD]);
// Shapes a placed block may replace (plants, hanging ivy, liquids, air).
const REPLACEABLE_SHAPES = new Set(['none', 'cross', 'vine', 'liquid']);
// Faces a torch or ivy can hang on: full blocks only.
const SUPPORT_SHAPES = new Set(['cube']);

export const isReplaceable = (id) => REPLACEABLE_SHAPES.has(BLOCKS[id]?.shape);

// Wall side state 1..4 = the wall is on -x, +x, -z, +z; the face normal points away from that wall.
export function wallSide(nx, nz) {
  if (nx > 0) return 1;
  if (nx < 0) return 2;
  if (nz > 0) return 3;
  if (nz < 0) return 4;
  return 0;
}

// Stairs facing 0..3 = the high back side toward -z, +x, +z, -x: the side the player looks toward.
export function stairsFacing(yaw) {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  if (Math.abs(fx) > Math.abs(fz)) return fx > 0 ? 1 : 3;
  return fz > 0 ? 2 : 0;
}

// Log axis 0 y / 1 x / 2 z: along the clicked face's normal.
export function logAxis(nx, nz) {
  if (nx) return 1;
  return nz ? 2 : 0;
}

// Clicking a bottom face, or the upper half of a side face, puts a half block up against the ceiling.
function upperHalf(hit, ny) {
  return ny < 0 || (ny === 0 && hit.point.y - hit.y > 0.5);
}

function isSupport(world, x, y, z) {
  const block = BLOCKS[world.getId(x, y, z)];
  return !!block?.solid && SUPPORT_SHAPES.has(block.shape);
}

function stateFor(world, block, cell, face, hit, yaw) {
  const { nx, ny, nz } = face;
  switch (block.shape) {
    case 'stairs':
      return stairsFacing(yaw) | (upperHalf(hit, ny) ? STAIRS_UPSIDE_DOWN : 0);
    case 'slab':
      return upperHalf(hit, ny) ? SLAB_TOP : 0;
    case 'torch':
      if (ny > 0) return isSupport(world, cell.x, cell.y - 1, cell.z) ? 0 : null;
      if (ny < 0) return null;
      return isSupport(world, cell.x - nx, cell.y, cell.z - nz) ? wallSide(nx, nz) : null;
    case 'vine':
      if (ny !== 0) return null;
      return isSupport(world, cell.x - nx, cell.y, cell.z - nz) ? wallSide(nx, nz) : null;
    case 'cross':
      return PLANT_SOIL.has(world.getId(cell.x, cell.y - 1, cell.z)) ? 0 : null;
    default:
      return LOGS.has(block.id) ? logAxis(nx, nz) : 0;
  }
}

/**
 * The placement of block `blockId` against raycast hit `hit` while looking along `yaw`:
 * {x, y, z, state} or null when it cannot go there. A plant or ivy that was hit is replaced in place
 * (as if its supporting block's top face was clicked).
 */
export function planPlacement(world, hit, blockId, yaw) {
  const block = BLOCKS[blockId];
  if (!block || block.shape === 'liquid' || block.shape === 'none') return null;
  let cell;
  let face;
  if (isReplaceable(hit.id) && hit.id !== blockId) {
    cell = { x: hit.x, y: hit.y, z: hit.z };
    face = { nx: 0, ny: 1, nz: 0 };
  } else {
    cell = { x: hit.x + hit.nx, y: hit.y + hit.ny, z: hit.z + hit.nz };
    face = hit;
  }
  if (cell.y < 0 || cell.y >= HEIGHT) return null;
  if (!isReplaceable(world.getId(cell.x, cell.y, cell.z))) return null;
  const state = stateFor(world, block, cell, face, hit, yaw);
  return state === null ? null : { ...cell, state };
}
