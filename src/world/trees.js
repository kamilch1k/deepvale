// Trees: oaks, big two-trunk oaks and conical pines, scattered per biome on a jittered grid.
import { Rng, hash2, hash3, hashInt } from '../core/rng.js';
import { BLOCK } from '../blocks/registry.js';
import { SEA_LEVEL, LOG_BARK } from './constants.js';
import { BIOME } from './generator.js';
import { line, blob } from './writer.js';

const TREE_CELL = 4;
// Farthest a leaf can reach from its trunk cell (big oak branch plus its blob).
export const TREE_MARGIN = 11;
export const TREE_LINE = 92;
const TREE_MAX_SLOPE = 2;
// Chance of a tree per TREE_CELL square, by biome index (see BIOME in generator.js).
const TREE_CHANCE = [0, 0, 0, 0.035, 0.8, 0.75, 0.14, 0, 0.12];
const BIG_OAK_CHANCE = [0, 0, 0, 0.35, 0.1, 0, 0, 0, 0.05];
const FOREST_PINE_SHARE = 0.18;
const CLUSTER_BLOBS = [2, 4];
const CLUSTER_FLATTEN = 0.75;
const LEAF_RAGGED = 0.6;
const PINE_R = [2.0, 2.7];
const PINE_MIN_R = 0.9;
const PINE_TIER = [1, 0.72, 0.5];
const PINE_RAGGED = 0.8;

// Grown logs show bark on every face (sawn ends only appear on logs the player places).
const log = (w, ax, ay, az, bx, by, bz, id) => line(w, ax, ay, az, bx, by, bz, id, LOG_BARK);

// A leaf cluster: a few small overlapping ragged blobs around (x, y, z), so crowns are lumpy with gaps.
function cluster(w, rng, seed, x, y, z, spread, rMin, rMax) {
  const blobs = rng.int(CLUSTER_BLOBS[0], CLUSTER_BLOBS[1]);
  for (let i = 0; i < blobs; i++) {
    const r = rng.range(rMin, rMax);
    const ox = Math.round(x + rng.range(-spread, spread));
    const oz = Math.round(z + rng.range(-spread, spread));
    const oy = Math.round(y + rng.range(-0.5, 1));
    blob(w, seed, ox, oy, oz, r, r * CLUSTER_FLATTEN, BLOCK.OAK_LEAVES, LEAF_RAGGED);
  }
}

// A trunk that wanders a block or two as it climbs; returns its top.
function trunk(w, rng, x, y, z, h, id) {
  let cx = x;
  let cz = z;
  let base = y;
  const bends = rng.int(0, 2);
  for (let k = 0; k <= bends; k++) {
    const top = k === bends ? y + h - 1 : base + Math.round(h / (bends + 1)) - 1;
    const nx = k === 0 ? cx : cx + rng.int(-1, 1);
    const nz = k === 0 ? cz : cz + rng.int(-1, 1);
    log(w, cx, base, cz, nx, top, nz, id);
    cx = nx;
    cz = nz;
    base = top + 1;
  }
  return { x: cx, y: y + h - 1, z: cz };
}

// Crooked limbs climbing outward from the upper trunk, each ending in a leaf cluster.
function limbs(w, rng, seed, x, y0, y1, z, count, reach) {
  const turn = rng.range(0, Math.PI * 2);
  for (let i = 0; i < count; i++) {
    const a = turn + (i / count) * Math.PI * 2 + rng.range(-0.5, 0.5);
    const len = rng.range(reach[0], reach[1]);
    const by = rng.int(y0, y1);
    const ex = Math.round(x + Math.cos(a) * len);
    const ez = Math.round(z + Math.sin(a) * len);
    const ey = by + rng.int(1, 3);
    const mx = Math.round(x + Math.cos(a) * len * 0.5);
    const mz = Math.round(z + Math.sin(a) * len * 0.5);
    log(w, x, by, z, mx, by + 1, mz, BLOCK.OAK_LOG);
    log(w, mx, by + 1, mz, ex, ey, ez, BLOCK.OAK_LOG);
    cluster(w, rng, seed, ex, ey + 1, ez, 1.2, 1.5, 2.2);
  }
}

function oak(w, rng, seed, x, y, z) {
  w.set(x, y - 1, z, BLOCK.DIRT);
  const h = rng.int(6, 10);
  const top = trunk(w, rng, x, y, z, h, BLOCK.OAK_LOG);
  limbs(w, rng, seed, top.x, y + Math.round(h * 0.55), top.y - 1, top.z, rng.int(2, 3), [2.5, 4]);
  cluster(w, rng, seed, top.x, top.y + 1, top.z, 1.5, 1.7, 2.3);
}

function bigOak(w, rng, seed, x, y, z) {
  const h = rng.int(9, 13);
  for (let dz = 0; dz < 2; dz++) {
    for (let dx = 0; dx < 2; dx++) log(w, x + dx, y - 1, z + dz, x + dx, y + h, z + dz, BLOCK.OAK_LOG);
  }
  limbs(w, rng, seed, x, y + Math.round(h * 0.45), y + h - 1, z, rng.int(4, 5), [3.5, 5.5]);
  cluster(w, rng, seed, x, y + h + 1, z, 2.2, 2, 2.6);
}

// A narrow spire: tiers of needles that shrink toward the top, each tier a wide whorl then two thinner
// layers, every layer ragged and a little off-centre.
function pine(w, rng, seed, x, y, z) {
  const h = rng.int(10, 17);
  const top = y + h;
  const maxR = rng.range(PINE_R[0], PINE_R[1]);
  const start = y + rng.int(2, 4);
  log(w, x, y, z, x, top - 1, z, BLOCK.PINE_LOG);
  w.set(x, y - 1, z, BLOCK.DIRT);
  for (let ly = start; ly <= top + 1; ly++) {
    const t = (top + 1 - ly) / (top + 1 - start);
    const tier = PINE_TIER[(ly - start) % PINE_TIER.length];
    const r = ly >= top ? 0 : Math.max(PINE_MIN_R, (PINE_MIN_R + (maxR - PINE_MIN_R) * t) * tier + rng.range(-0.3, 0.3));
    const ox = rng.range(-0.4, 0.4);
    const oz = rng.range(-0.4, 0.4);
    const ri = Math.ceil(r + 0.5);
    for (let dz = -ri; dz <= ri; dz++) {
      for (let dx = -ri; dx <= ri; dx++) {
        const d = Math.hypot(dx - ox, dz - oz);
        // Needles always hug the trunk, so its top never pokes out bare above the cone.
        const hug = ly < top ? Math.abs(dx) + Math.abs(dz) <= 1 : dx === 0 && dz === 0;
        const ragged = hash3(seed, x + dx, ly, z + dz) * PINE_RAGGED * Math.min(1, r / 2);
        if (hug || d <= r - ragged) w.setIfFree(x + dx, ly, z + dz, BLOCK.PINE_NEEDLES);
      }
    }
  }
}

function treeKind(biome, rng) {
  if (biome === BIOME.PINE || biome === BIOME.MOUNTAIN) return pine;
  if (biome === BIOME.FOREST && rng.chance(FOREST_PINE_SHARE)) return pine;
  return rng.chance(BIG_OAK_CHANCE[biome]) ? bigOak : oak;
}

function insideAny(sites, x, z) {
  for (const s of sites) {
    if (x >= s.x0 - 2 && x <= s.x1 + 2 && z >= s.z0 - 2 && z <= s.z1 + 2) return true;
  }
  return false;
}

export function placeTrees(t, w, sites) {
  const seed = t.seed;
  const c0x = Math.floor((w.x0 - TREE_MARGIN) / TREE_CELL);
  const c1x = Math.floor((w.x1 + TREE_MARGIN) / TREE_CELL);
  const c0z = Math.floor((w.z0 - TREE_MARGIN) / TREE_CELL);
  const c1z = Math.floor((w.z1 + TREE_MARGIN) / TREE_CELL);
  for (let gz = c0z; gz <= c1z; gz++) {
    for (let gx = c0x; gx <= c1x; gx++) {
      const x = gx * TREE_CELL + Math.floor(hash2(seed + 21, gx, gz) * TREE_CELL);
      const z = gz * TREE_CELL + Math.floor(hash2(seed + 22, gx, gz) * TREE_CELL);
      const col = t.column(x, z);
      const h = col.height;
      const biome = col.biome;
      const density = 0.55 + 0.9 * Math.max(0, t.flora.noise2(x / 90 + 17, z / 90));
      if (hash2(seed + 23, gx, gz) > TREE_CHANCE[biome] * density) continue;
      if (h <= SEA_LEVEL || h >= TREE_LINE || !t.caveSafe(x, z) || insideAny(sites, x, z)) continue;
      const slope = Math.max(
        Math.abs(t.height(x + 1, z) - h), Math.abs(t.height(x - 1, z) - h),
        Math.abs(t.height(x, z + 1) - h), Math.abs(t.height(x, z - 1) - h),
      );
      if (slope > TREE_MAX_SLOPE) continue;
      const rng = new Rng(hashInt(seed, x, z, 77));
      treeKind(biome, rng)(w, rng, seed, x, h + 1, z);
    }
  }
}
