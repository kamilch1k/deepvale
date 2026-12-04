// Block collision shapes and swept AABB movement against them (player now, mobs can reuse it).
// Boxes are flat [minX, minY, minZ, maxX, maxY, maxZ]; a body is its feet-centre position plus
// half width and height.
import { BLOCKS } from '../blocks/registry.js';
import { blockId, blockState } from '../world/constants.js';

const EMPTY = [];
const FULL = [[0, 0, 0, 1, 1, 1]];
// Stairs facing 0..3 = the high (back) side toward -z, +x, +z, -x; state bit 2 flips upside down.
const FACING = [
  [0, 0, 0, 1, 1, 0.5],
  [0.5, 0, 0, 1, 1, 1],
  [0, 0, 0.5, 1, 1, 1],
  [0, 0, 0, 0.5, 1, 1],
];
const UPSIDE_DOWN = 4;
// Overlap slack so a body resting exactly on a face never counts as inside it.
const EPS = 1e-5;
// Crouching stops at an edge when the drop below the body would be deeper than this.
const EDGE_DROP = 0.55;
const EDGE_STEP = 0.05;

const shapeCache = new Map();

function stairBoxes(state) {
  const upside = (state & UPSIDE_DOWN) !== 0;
  const back = FACING[state & 3];
  const half = upside ? [0, 0.5, 0, 1, 1, 1] : [0, 0, 0, 1, 0.5, 1];
  const quarter = upside ? [back[0], 0, back[2], back[3], 0.5, back[5]] : [back[0], 0.5, back[2], back[3], 1, back[5]];
  return [half, quarter];
}

// The real collision boxes of a stored cell, in block-local 0..1 coordinates.
export function collisionBoxes(raw) {
  let boxes = shapeCache.get(raw);
  if (boxes) return boxes;
  const block = BLOCKS[blockId(raw)];
  if (!block?.solid) boxes = EMPTY;
  else if (block.shape === 'slab') boxes = [[0, 0, 0, 1, 0.5, 1]];
  else if (block.shape === 'stairs') boxes = stairBoxes(blockState(raw));
  else boxes = FULL;
  shapeCache.set(raw, boxes);
  return boxes;
}

const found = [];

// Collects world-space boxes of every solid cell touching the region into `found`.
function gather(world, x0, y0, z0, x1, y1, z1) {
  found.length = 0;
  for (let y = Math.floor(y0); y <= Math.floor(y1); y++) {
    for (let z = Math.floor(z0); z <= Math.floor(z1); z++) {
      for (let x = Math.floor(x0); x <= Math.floor(x1); x++) {
        const raw = world.getRaw(x, y, z);
        if (raw === 0) continue;
        for (const b of collisionBoxes(raw)) {
          found.push(x + b[0], y + b[1], z + b[2], x + b[3], y + b[4], z + b[5]);
        }
      }
    }
  }
  return found.length / 6;
}

function overlapsOn(p, b, i, axis) {
  return p[axis] < b[i + axis + 3] - EPS && p[axis + 3] > b[i + axis] + EPS;
}

// Shortens a move along one axis so the box `p` stops at the first face it would cross.
function clipAxis(p, axis, d) {
  const o1 = (axis + 1) % 3;
  const o2 = (axis + 2) % 3;
  for (let i = 0; i < found.length; i += 6) {
    if (!overlapsOn(p, found, i, o1) || !overlapsOn(p, found, i, o2)) continue;
    if (d > 0 && p[axis + 3] <= found[i + axis] + EPS) d = Math.min(d, found[i + axis] - p[axis + 3]);
    else if (d < 0 && p[axis] >= found[i + axis + 3] - EPS) d = Math.max(d, found[i + axis + 3] - p[axis]);
  }
  return d;
}

function shift(p, axis, d) {
  p[axis] += d;
  p[axis + 3] += d;
}

function boxOf(pos, half, height, out) {
  out[0] = pos.x - half;
  out[1] = pos.y;
  out[2] = pos.z - half;
  out[3] = pos.x + half;
  out[4] = pos.y + height;
  out[5] = pos.z + half;
  return out;
}

const box = new Float64Array(6);
const probe = new Float64Array(6);

// Moves the box through gathered geometry: Y first, then X, then Z. Returns the applied deltas.
function sweep(p, dx, dy, dz, out) {
  out[1] = clipAxis(p, 1, dy);
  shift(p, 1, out[1]);
  out[0] = clipAxis(p, 0, dx);
  shift(p, 0, out[0]);
  out[2] = clipAxis(p, 2, dz);
  shift(p, 2, out[2]);
  return out;
}

function anyOverlap(world, p) {
  gather(world, p[0], p[1], p[2], p[3], p[4], p[5]);
  for (let i = 0; i < found.length; i += 6) {
    if (overlapsOn(p, found, i, 0) && overlapsOn(p, found, i, 1) && overlapsOn(p, found, i, 2)) return true;
  }
  return false;
}

function supported(world, pos, half, x, z) {
  probe[0] = x - half;
  probe[1] = pos.y - EDGE_DROP;
  probe[2] = z - half;
  probe[3] = x + half;
  probe[4] = pos.y;
  probe[5] = z + half;
  return anyOverlap(world, probe);
}

// Cuts a horizontal move back until the body would still stand on something.
function edgeSafe(world, pos, half, d, axis) {
  const step = Math.sign(d) * EDGE_STEP;
  while (d !== 0) {
    const x = axis === 0 ? pos.x + d : pos.x;
    const z = axis === 2 ? pos.z + d : pos.z;
    if (supported(world, pos, half, x, z)) return d;
    d = Math.abs(d) <= EDGE_STEP ? 0 : d - step;
  }
  return 0;
}

const applied = [0, 0, 0];
const stepped = [0, 0, 0];

/**
 * Moves a body (feet-centre `pos`, mutated) by (dx, dy, dz) against solid blocks.
 * opts.stepUp: height it may climb when blocked sideways (on the ground only).
 * opts.edgeSafe: refuse to walk off ledges deeper than EDGE_DROP (crouching).
 * Returns {hitX, hitY, hitZ, landed}.
 */
export function moveBody(world, pos, half, height, dx, dy, dz, opts = {}) {
  if (opts.edgeSafe) {
    dx = edgeSafe(world, pos, half, dx, 0);
    dz = edgeSafe(world, pos, half, dz, 2);
    if (dx !== 0 && dz !== 0 && !supported(world, pos, half, pos.x + dx, pos.z + dz)) dz = 0;
  }
  const climb = opts.stepUp ?? 0;
  const reach = Math.max(Math.abs(dx), Math.abs(dz));
  gather(
    world,
    pos.x - half - reach, pos.y + Math.min(dy, 0) - 1, pos.z - half - reach,
    pos.x + half + reach, pos.y + height + Math.max(dy, 0) + climb, pos.z + half + reach,
  );
  sweep(boxOf(pos, half, height, box), dx, dy, dz, applied);
  const blockedSide = applied[0] !== dx || applied[2] !== dz;

  if (climb > 0 && blockedSide && dy <= 0) {
    boxOf(pos, half, height, probe);
    const up = clipAxis(probe, 1, climb);
    shift(probe, 1, up);
    sweep(probe, dx, 0, dz, stepped);
    const down = clipAxis(probe, 1, -up + Math.min(dy, 0));
    shift(probe, 1, down);
    const plain = applied[0] ** 2 + applied[2] ** 2;
    if (stepped[0] ** 2 + stepped[2] ** 2 > plain + EPS) {
      box.set(probe);
      applied[0] = stepped[0];
      applied[1] = up + down;
      applied[2] = stepped[2];
    }
  }

  pos.set((box[0] + box[3]) / 2, box[1], (box[2] + box[5]) / 2);
  return {
    hitX: applied[0] !== dx,
    hitY: applied[1] !== dy,
    hitZ: applied[2] !== dz,
    landed: dy < 0 && applied[1] > dy,
  };
}

// True when the body's box overlaps any solid block (placement checks, spawn search).
export function bodyBlocked(world, pos, half, height) {
  return anyOverlap(world, boxOf(pos, half, height, probe));
}
