// Castle ruins, watchtowers, small ruins and dragon roosts (trees are in trees.js).
// Every structure is a pure function of the seed and its own position: each chunk rebuilds every
// structure whose bounds touch it and keeps only the cells inside itself, so borders always match.
// Builders never branch on what a chunk already holds except per cell (setIfFree), which is also consistent.
import { Rng, hash2, hash3, hashInt } from '../core/rng.js';
import { BLOCK } from '../blocks/registry.js';
import { HEIGHT, SEA_LEVEL, pack } from './constants.js';
import { BIOME } from './generator.js';
import { Writer, AXIS_Y, line } from './writer.js';
import { placeTrees, TREE_MARGIN, TREE_LINE } from './trees.js';

// Stairs facing: the tall half is on this side, the side you climb towards (0 -z, 1 +x, 2 +z, 3 -x).
const FACE_NZ = 0;
const FACE_PX = 1;
const FACE_PZ = 2;
const FACE_NX = 3;
const SPIRAL = [[-1, -1, 1], [0, -1, 1], [1, -1, 2], [1, 0, 2], [1, 1, 3], [0, 1, 3], [-1, 1, 0], [-1, 0, 0]];

// Region-grid placement, one candidate site per region: [kind, region size, tries, chance].
const KINDS = {
  castle: { region: 256, tries: 5, chance: 1, reach: 24 },
  tower: { region: 144, tries: 2, chance: 0.6, reach: 6 },
  ruin: { region: 96, tries: 2, chance: 0.5, reach: 7 },
  roost: { region: 384, tries: 1, chance: 1, reach: 11 },
};
const KIND_IDS = { castle: 1, tower: 2, ruin: 3, roost: 4 };
const CASTLE_FLATNESS = 7;
const TOWER_FLATNESS = 5;
const RUIN_FLATNESS = 4;
const ROOST_MIN_HEIGHT = 90;
const ROOST_COARSE_STEP = 24;
const ROOST_FINE_STEP = 4;
// The nest sinks into its summit to the ground height around the rim (the summit above it is cleared),
// so it never stands on a pillar of fill; it sinks no deeper than the clearing reaches.
const ROOST_RIM_SAMPLE = 7;
const ROOST_MAX_SINK = 11;
const WALL_H = 8;
const TOWER_R = 3.6;
const TOWER_H = WALL_H + 6;
const KEEP_FLOOR_H = 5;
const KEEP_FLOORS = 3;
const MOSS_SHARE = 0.45;
const NORTH_MOSS = 2;
const PATCH_SHARE = 0.04;
// Stepped stone skirt around the castle walls where the ground falls away.
const PLINTH = 2;
const ROOST_SPIRES = [5, 8];
const ROOST_EDGE_BITE = 2.5;
const ROOST_SCORCH = 2;
const ROOST_SPIRE_H = [3, 7];

// Smooth 1D value noise from hashes, 0..1.
function vnoise(seed, x) {
  const i = Math.floor(x);
  const f = x - i;
  const s = f * f * (3 - 2 * f);
  return hash2(seed, i, 0) * (1 - s) + hash2(seed, i + 1, 0) * s;
}

// One dominant wall stone; moss (the caller's share, more on north faces) and a few patched stones.
function masonry(seed, x, y, z, mossy, north = false) {
  const r = hash3(seed, x, y, z);
  if (r < mossy * MOSS_SHARE * (north ? NORTH_MOSS : 1)) return BLOCK.MOSSY_COBBLESTONE;
  if (r > 1 - PATCH_SHARE) return BLOCK.COBBLESTONE;
  return BLOCK.CASTLE_WALL;
}

function rubble(seed, x, y, z) {
  const r = hash3(seed + 9, x, y, z);
  if (r < 0.35) return BLOCK.MOSSY_COBBLESTONE;
  if (r < 0.6) return BLOCK.COBBLESTONE;
  if (r < 0.8) return BLOCK.STONE_BRICK_SLAB;
  return BLOCK.MOSSY_BRICKS;
}

// ---- site finding ----

function spread(t, x0, z0, x1, z1) {
  let lo = HEIGHT;
  let hi = 0;
  let sum = 0;
  let wet = false;
  for (let i = 0; i <= 2; i++) {
    for (let j = 0; j <= 2; j++) {
      const col = t.column(Math.round(x0 + ((x1 - x0) * i) / 2), Math.round(z0 + ((z1 - z0) * j) / 2));
      lo = Math.min(lo, col.height);
      hi = Math.max(hi, col.height);
      sum += col.height;
      const b = col.biome;
      wet ||= col.river > 0.05 || b === BIOME.LAKE || b === BIOME.RIVER || b === BIOME.BEACH || b === BIOME.SWAMP;
    }
  }
  return { lo, hi, mean: Math.round(sum / 9), wet };
}

// The highest summit in the region that no cave or ravine cuts through, so the nest sits on solid rock.
function roostSite(t, rx, rz, size) {
  let best = null;
  for (let z = rz * size + 16; z < (rz + 1) * size - 16; z += ROOST_COARSE_STEP) {
    for (let x = rx * size + 16; x < (rx + 1) * size - 16; x += ROOST_COARSE_STEP) {
      const h = t.height(x, z);
      if ((!best || h > best.h) && t.caveSafe(x, z)) best = { x, z, h };
    }
  }
  if (!best) return null;
  const c = { ...best };
  for (let dz = -16; dz <= 16; dz += ROOST_FINE_STEP) {
    for (let dx = -16; dx <= 16; dx += ROOST_FINE_STEP) {
      const h = t.height(c.x + dx, c.z + dz);
      if (h > best.h && t.caveSafe(c.x + dx, c.z + dz)) best = { x: c.x + dx, z: c.z + dz, h };
    }
  }
  if (best.h < ROOST_MIN_HEIGHT) return null;
  let rim = best.h;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    rim = Math.min(rim, t.height(Math.round(best.x + Math.cos(a) * ROOST_RIM_SAMPLE), Math.round(best.z + Math.sin(a) * ROOST_RIM_SAMPLE)));
  }
  return { ...best, h: Math.max(rim, best.h - ROOST_MAX_SINK) };
}

function makeSite(kind, key, x, y, z, hw, hd, extra) {
  const reach = KINDS[kind].reach;
  return { kind, key, x, y, z, hw, hd, x0: x - hw - reach, x1: x + hw + reach, z0: z - hd - reach, z1: z + hd + reach, ...extra };
}

function findSite(t, kind, rx, rz) {
  const spec = KINDS[kind];
  const seed = t.seed;
  const size = spec.region;
  const kid = KIND_IDS[kind];
  if (hash2(seed + 40 + kid, rx, rz) > spec.chance) return null;
  if (kind === 'roost') {
    const p = roostSite(t, rx, rz, size);
    return p && makeSite(kind, hashInt(seed, p.x, p.z, kid), p.x, p.h, p.z, 7, 7);
  }
  for (let k = 0; k < spec.tries; k++) {
    const key = hashInt(seed, rx, rz, kid * 16 + k);
    const rng = new Rng(key);
    const margin = 32;
    const x = rx * size + margin + Math.floor(rng.next() * (size - 2 * margin));
    const z = rz * size + margin + Math.floor(rng.next() * (size - 2 * margin));
    const hw = kind === 'castle' ? rng.int(13, 17) : kind === 'tower' ? 4 : rng.int(3, 4);
    const hd = kind === 'castle' ? rng.int(13, 17) : kind === 'tower' ? 4 : rng.int(3, 5);
    const s = spread(t, x - hw, z - hd, x + hw, z + hd);
    const flat = kind === 'castle' ? CASTLE_FLATNESS : kind === 'tower' ? TOWER_FLATNESS : RUIN_FLATNESS;
    if (s.wet || s.lo <= SEA_LEVEL + 1 || s.hi - s.lo > flat || s.hi > TREE_LINE) continue;
    if (!t.caveSafe(x, z)) continue;
    const y = kind === 'tower' ? s.lo : s.mean;
    return makeSite(kind, key, x, y, z, hw, hd, { gate: rng.int(0, 3) });
  }
  return null;
}

const siteCache = new Map();
function siteAt(t, kind, rx, rz) {
  const key = `${t.seed}:${kind}:${rx},${rz}`;
  if (!siteCache.has(key)) siteCache.set(key, findSite(t, kind, rx, rz));
  return siteCache.get(key);
}

function sitesIn(t, kind, x0, z0, x1, z1) {
  const spec = KINDS[kind];
  const pad = 2 * spec.reach + 16;
  const out = [];
  for (let rz = Math.floor((z0 - pad) / spec.region); rz <= Math.floor((z1 + pad) / spec.region); rz++) {
    for (let rx = Math.floor((x0 - pad) / spec.region); rx <= Math.floor((x1 + pad) / spec.region); rx++) {
      const s = siteAt(t, kind, rx, rz);
      if (s && s.x1 >= x0 && s.x0 <= x1 && s.z1 >= z0 && s.z0 <= z1) out.push(s);
    }
  }
  return out;
}

// ---- builders ----

// Fill under a column down to the terrain so nothing floats, and clear above the floor.
function settle(t, w, x, z, y0, fill, clearTo) {
  if (w.at(x, y0, z) < 0) return;
  const h = t.height(x, z);
  for (let y = Math.min(h, y0 - 1); y < y0; y++) w.set(x, y, z, fill);
  for (let y = y0 + 1; y <= clearTo; y++) w.set(x, y, z, 0);
}

// Merlons on every other block, a few lost, some overgrown.
function crenel(w, seed, x, y, z) {
  const r = hash3(seed + 5, x, y, z);
  if (((x + z) & 1) === 0 && r > 0.12) w.set(x, y, z, masonry(seed, x, y, z, 0.1));
  else if (r < 0.06) w.setIfFree(x, y, z, BLOCK.TALL_GRASS);
}

// Ivy hanging down the outside face of a wall column at (x, z), out towards (ox, oz).
function ivy(w, seed, x, z, ox, oz, y0, top) {
  if (vnoise(seed + 4, (x + z) / 4) < 0.72) return;
  const length = 2 + Math.floor(hash2(seed + 6, x, z) * (top - y0));
  // Vine state names the wall side: 1 -x, 2 +x, 3 -z, 4 +z.
  const side = ox > 0 ? 1 : ox < 0 ? 2 : oz > 0 ? 3 : 4;
  for (let y = top; y > top - length && y > y0; y--) w.setIfFree(x + ox, y, z + oz, pack(BLOCK.IVY, side));
}

// Steps of stone under the ground just outside the walls, one block lower per ring outward.
function plinth(t, w, seed, x, z, ring, y0) {
  const top = y0 - ring;
  const h = t.height(x, z);
  for (let y = h + 1; y <= top; y++) w.set(x, y, z, hash3(seed + 12, x, y, z) < 0.3 ? BLOCK.MOSSY_COBBLESTONE : BLOCK.COBBLESTONE);
}

// A round tower; castle towers have rotted floors every few metres and may be collapsed on one side,
// watchtowers keep one floor at the top.
function roundTower(t, w, seed, cx, cz, y0, height, rng, castleTower) {
  const collapse = !castleTower || rng.chance(0.3) ? 0 : rng.int(2, 7);
  const a = rng.range(0, Math.PI * 2);
  const ux = Math.cos(a);
  const uz = Math.sin(a);
  const r = Math.ceil(TOWER_R);
  for (let dz = -r; dz <= r; dz++) {
    for (let dx = -r; dx <= r; dx++) {
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d > TOWER_R) continue;
      const x = cx + dx;
      const z = cz + dz;
      const top = y0 + height - Math.floor((collapse * (1 + (dx * ux + dz * uz) / TOWER_R)) / 2);
      settle(t, w, x, z, y0, BLOCK.COBBLESTONE, top + 2);
      const wall = d > TOWER_R - 1.5;
      for (let y = y0; y <= top; y++) {
        const slit = wall && (dx === 0 || dz === 0) && (y - y0) % 4 === 2;
        const level = castleTower ? (y - y0) % KEEP_FLOOR_H === 0 : y === y0 || y === top;
        const floor = !wall && level && hash3(seed + 7, x, y, z) > (castleTower ? 0.2 : 0);
        if (wall && !slit) w.set(x, y, z, masonry(seed, x, y, z, Math.max(0, 0.3 - (y - y0) * 0.03)));
        else if (floor) w.set(x, y, z, y === y0 ? BLOCK.COBBLESTONE : BLOCK.PLANKS);
        else w.set(x, y, z, 0);
      }
      if (wall && d > TOWER_R - 1 && collapse === 0) crenel(w, seed, x, top + 1, z);
    }
  }
}

// One straight flight per storey along an inner wall, alternating sides, with a hole cut in the floor above.
// Flights run along x when the door is on an x side so they never block the doorway.
function keepStairs(w, k, alongX, kx0, kz0, kx1, kz1, yb) {
  const even = (k & 1) === 0;
  const face = alongX ? (even ? FACE_PX : FACE_NX) : even ? FACE_PZ : FACE_NZ;
  for (let s = 0; s < KEEP_FLOOR_H; s++) {
    const a = even ? 1 + s : -1 - s;
    const x = alongX ? (even ? kx0 : kx1) + a : even ? kx0 + 1 : kx1 - 1;
    const z = alongX ? (even ? kz0 + 1 : kz1 - 1) : (even ? kz0 : kz1) + a;
    w.set(x, yb + 1 + s, z, pack(BLOCK.STONE_BRICK_STAIRS, face));
    if (s < KEEP_FLOOR_H - 1) w.set(x, yb + KEEP_FLOOR_H, z, 0);
  }
}

function keep(w, s, seed, rng, y0) {
  const back = (s.gate + 2) & 3;
  const khw = rng.int(4, 5);
  const khd = rng.int(4, 5);
  const off = Math.min(s.hw, s.hd) - Math.max(khw, khd) - 4;
  const kx = s.x + (back === 1 ? off : back === 3 ? -off : 0);
  const kz = s.z + (back === 2 ? off : back === 0 ? -off : 0);
  const [kx0, kx1, kz0, kz1] = [kx - khw, kx + khw, kz - khd, kz + khd];
  const roof = y0 + KEEP_FLOOR_H * KEEP_FLOORS;
  for (let x = kx0; x <= kx1; x++) {
    for (let z = kz0; z <= kz1; z++) {
      const edgeX = x === kx0 || x === kx1;
      const edgeZ = z === kz0 || z === kz1;
      for (let y = y0; y <= roof; y++) {
        const level = (y - y0) % KEEP_FLOOR_H;
        if (edgeX || edgeZ) {
          const along = edgeX ? z - kz0 : x - kx0;
          const window = !(edgeX && edgeZ) && along % 3 === 1 && (level === 2 || level === 3);
          w.set(x, y, z, window ? 0 : edgeX && edgeZ ? BLOCK.CASTLE_WALL : masonry(seed, x, y, z, 0.12));
        } else if (level === 0) {
          w.set(x, y, z, y === y0 ? BLOCK.COBBLESTONE : y === roof ? BLOCK.STONE_BRICKS : BLOCK.PLANKS);
        } else {
          w.set(x, y, z, 0);
        }
      }
      if (edgeX || edgeZ) crenel(w, seed, x, roof + 1, z);
    }
  }
  const door = s.gate;
  for (let k = 0; k < KEEP_FLOORS; k++) keepStairs(w, k, (door & 1) === 1, kx0, kz0, kx1, kz1, y0 + k * KEEP_FLOOR_H);
  const dx = door === 1 ? kx1 : door === 3 ? kx0 : kx;
  const dz = door === 2 ? kz1 : door === 0 ? kz0 : kz;
  for (let y = y0 + 1; y <= y0 + 3; y++) w.set(dx, y, dz, 0);
  // A collapsed corner: a sphere of missing masonry over one upper corner, its stones heaped below.
  const cxr = rng.chance(0.5) ? kx0 : kx1;
  const czr = rng.chance(0.5) ? kz0 : kz1;
  const rad = rng.range(3.5, 5);
  for (let x = cxr - 5; x <= cxr + 5; x++) {
    for (let z = czr - 5; z <= czr + 5; z++) {
      for (let y = roof - 6; y <= roof + 1; y++) {
        const d = Math.hypot(x - cxr, (y - roof) * 0.8, z - czr);
        if (d < rad && x >= kx0 && x <= kx1 && z >= kz0 && z <= kz1) w.set(x, y, z, 0);
      }
      const heap = Math.hypot(x - cxr, z - czr);
      if (heap < 3.5 && (x < kx0 || x > kx1 || z < kz0 || z > kz1) && hash2(seed + 8, x, z) < 0.6) {
        w.set(x, y0 + 1, z, rubble(seed, x, y0 + 1, z));
      }
    }
  }
}

function castle(t, w, s) {
  const seed = s.key;
  const rng = new Rng(s.key);
  const { x: cx, z: cz, hw, hd, y: y0 } = s;
  const xa = Math.max(cx - hw - PLINTH, w.x0);
  const xb = Math.min(cx + hw + PLINTH, w.x1);
  const za = Math.max(cz - hd - PLINTH, w.z0);
  const zb = Math.min(cz + hd + PLINTH, w.z1);
  for (let x = xa; x <= xb; x++) {
    for (let z = za; z <= zb; z++) {
      const dx = Math.abs(x - cx);
      const dz = Math.abs(z - cz);
      const ring = Math.max(dx - hw, dz - hd);
      if (ring > 0) {
        plinth(t, w, seed, x, z, ring, y0);
        continue;
      }
      const wallX = dx > hw - 2;
      const wallZ = dz > hd - 2;
      const h = t.height(x, z);
      if (!wallX && !wallZ) {
        settle(t, w, x, z, y0, BLOCK.DIRT, Math.max(h, y0 + 2));
        const path = Math.abs((s.gate & 1 ? z - cz : x - cx)) <= 1;
        w.set(x, y0, z, path ? (hash2(seed, x, z) < 0.5 ? BLOCK.GRAVEL : BLOCK.COBBLESTONE) : BLOCK.GRASS);
        const r = hash2(seed + 1, x, z);
        if (!path && r < 0.3) w.set(x, y0 + 1, z, BLOCK.TALL_GRASS);
        else if (r > 0.975) w.set(x, y0 + 1, z, rubble(seed, x, y0 + 1, z));
        continue;
      }
      const side = wallZ ? (z < cz ? 0 : 2) : x < cx ? 3 : 1;
      const p = (wallZ ? x : z) + side * 1000;
      const decay = Math.max(0, (vnoise(seed + side, p / 6) - 0.5) * 2.4 * WALL_H);
      const top = y0 + WALL_H - Math.floor(decay);
      settle(t, w, x, z, y0, BLOCK.COBBLESTONE, Math.max(h, top + 2));
      const along = wallZ ? x - cx : z - cz;
      const gate = side === s.gate && Math.abs(along) <= 1;
      for (let y = y0; y <= top; y++) {
        if (gate && y > y0 && y <= y0 + 4) w.set(x, y, z, 0);
        else w.set(x, y, z, masonry(seed, x, y, z, Math.max(0, 0.35 - (y - y0) * 0.04), z < cz));
      }
      if (dx === hw || dz === hd) {
        if (decay < 1) crenel(w, seed, x, top + 1, z);
        ivy(w, seed, x, z, dx === hw ? Math.sign(x - cx) : 0, dz === hd ? Math.sign(z - cz) : 0, y0, top);
      }
      if (decay > 3 && hash2(seed + 3, x, z) < 0.5) w.set(x, top + 1, z, rubble(seed, x, top + 1, z));
    }
  }
  keep(w, s, seed, rng, y0);
  const walk = y0 + WALL_H + 1;
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const tx = cx + sx * hw;
    const tz = cz + sz * hd;
    roundTower(t, w, seed, tx, tz, y0, TOWER_H, rng, true);
    // Ground door towards the courtyard and doors out onto both wall walks.
    for (const [dx, dz] of [[-2, -2], [-3, -2], [-2, -3]]) {
      for (let y = y0 + 1; y <= y0 + 2; y++) w.set(tx + dx * sx, y, tz + dz * sz, 0);
    }
    for (let d = 2; d <= 3; d++) {
      for (let y = walk; y <= walk + 1; y++) {
        w.set(tx - d * sx, y, tz, 0);
        w.set(tx, y, tz - d * sz, 0);
      }
    }
    spiralStairs(w, tx, tz, y0, TOWER_H);
  }
}

// Steps winding around a central post, with two blocks of headroom cut above each step.
function spiralStairs(w, cx, cz, y0, steps) {
  for (let k = 0; k < steps; k++) {
    const [dx, dz, face] = SPIRAL[k % SPIRAL.length];
    const y = y0 + 1 + k;
    w.set(cx + dx, y, cz + dz, pack(BLOCK.STONE_BRICK_STAIRS, face));
    w.set(cx + dx, y + 1, cz + dz, 0);
    w.set(cx + dx, y + 2, cz + dz, 0);
  }
  for (let y = y0; y <= y0 + steps; y++) w.set(cx, y, cz, BLOCK.COBBLESTONE);
}

function watchtower(t, w, s) {
  const rng = new Rng(s.key);
  const height = rng.int(14, 20);
  const y0 = s.y;
  roundTower(t, w, s.key, s.x, s.z, y0, height, rng, false);
  spiralStairs(w, s.x, s.z, y0, height);
  const door = s.gate;
  for (let d = 2; d <= 4; d++) {
    const x = s.x + (door === 1 ? d : door === 3 ? -d : 0);
    const z = s.z + (door === 2 ? d : door === 0 ? -d : 0);
    for (let y = y0 + 1; y <= y0 + 2; y++) w.set(x, y, z, 0);
  }
}

function ruin(t, w, s) {
  const seed = s.key;
  const { x: cx, z: cz, hw, hd, y: y0 } = s;
  for (let x = cx - hw; x <= cx + hw; x++) {
    for (let z = cz - hd; z <= cz + hd; z++) {
      if (w.at(x, y0, z) < 0) continue;
      const edge = Math.abs(x - cx) === hw || Math.abs(z - cz) === hd;
      const corner = Math.abs(x - cx) === hw && Math.abs(z - cz) === hd;
      settle(t, w, x, z, y0, BLOCK.COBBLESTONE, y0 + 6);
      w.set(x, y0, z, edge ? BLOCK.COBBLESTONE : hash2(seed, x, z) < 0.5 ? BLOCK.MOSSY_COBBLESTONE : BLOCK.DIRT);
      const r = hash2(seed + 1, x, z);
      if (!edge) {
        if (r < 0.35) w.set(x, y0 + 1, z, BLOCK.TALL_GRASS);
        else if (r > 0.93) w.set(x, y0 + 1, z, rubble(seed, x, y0 + 1, z));
        continue;
      }
      const doorway = z === cz && x === cx + hw;
      const height = corner ? 4 : Math.floor(vnoise(seed, (x + z) / 2.5) * 4.5);
      for (let y = y0 + 1; y <= y0 + height && !doorway; y++) {
        const id = corner ? pack(BLOCK.DARK_TIMBER, AXIS_Y) : hash3(seed, x, y, z) < 0.5 ? BLOCK.MOSSY_COBBLESTONE : BLOCK.COBBLESTONE;
        w.set(x, y, z, id);
      }
    }
  }
  line(w, cx - hw + 1, y0 + 1, cz - 1, cx + hw - 2, y0 + 1, cz + 1, BLOCK.DARK_TIMBER);
}

function roost(t, w, s) {
  const seed = s.key;
  const rng = new Rng(s.key);
  const { x: cx, z: cz } = s;
  const y0 = s.y - 1;
  const R = 8;
  for (let dz = -R - 2; dz <= R + 2; dz++) {
    for (let dx = -R - 2; dx <= R + 2; dx++) {
      const x = cx + dx;
      const z = cz + dz;
      if (w.at(x, y0, z) < 0) continue;
      const d = Math.hypot(dx, dz);
      const r = hash2(seed, x, z);
      if (d > R + 1.5 - hash2(seed + 3, x, z) * ROOST_EDGE_BITE) continue;
      // The summit rock carries the nest; only its top layers are scorched to ashstone.
      settle(t, w, x, z, y0, BLOCK.STONE, y0 + 12);
      for (let y = y0 - ROOST_SCORCH; y < y0; y++) w.set(x, y, z, BLOCK.ASHSTONE);
      w.set(x, y0, z, d < 5 && r < 0.4 ? BLOCK.GRAVEL : BLOCK.ASHSTONE);
      if (d >= 5.2 && d <= R) {
        const rim = 1 + Math.floor(vnoise(seed + 1, Math.atan2(dz, dx) * 4) * 3) + (r < 0.12 ? 3 : 0);
        for (let y = y0 + 1; y <= y0 + rim; y++) w.set(x, y, z, hash3(seed, x, y, z) < 0.2 ? BLOCK.COBBLESTONE : BLOCK.ASHSTONE);
      }
    }
  }
  const sticks = rng.int(6, 10);
  for (let i = 0; i < sticks; i++) {
    const a = rng.range(0, Math.PI * 2);
    const b = a + rng.range(0.4, 0.9);
    const rr = rng.range(5, 6.5);
    const yy = y0 + rng.int(2, 3);
    line(w, Math.round(cx + Math.cos(a) * rr), yy, Math.round(cz + Math.sin(a) * rr),
      Math.round(cx + Math.cos(b) * rr), yy, Math.round(cz + Math.sin(b) * rr), BLOCK.DARK_TIMBER);
  }
  roostSpires(w, rng, cx, y0, cz, R);
  w.set(cx, y0, cz, BLOCK.LAVA);
  w.set(cx, y0 - 1, cz, BLOCK.ASHSTONE);
}

// Leaning fangs of rock around the nest rim, thick at the root, so the nest is no tidy ring.
function roostSpires(w, rng, cx, y0, cz, radius) {
  const count = rng.int(ROOST_SPIRES[0], ROOST_SPIRES[1]);
  for (let i = 0; i < count; i++) {
    const a = rng.range(0, Math.PI * 2);
    const r = rng.range(radius - 2, radius + 1);
    const x = cx + Math.cos(a) * r;
    const z = cz + Math.sin(a) * r;
    const h = rng.int(ROOST_SPIRE_H[0], ROOST_SPIRE_H[1]);
    const lean = rng.range(0.1, 0.35);
    for (let k = 0; k < h; k++) {
      const px = Math.round(x + Math.cos(a) * lean * k);
      const pz = Math.round(z + Math.sin(a) * lean * k);
      w.set(px, y0 + 1 + k, pz, BLOCK.ASHSTONE);
      if (k < h / 2) w.set(px + (Math.cos(a) > 0 ? -1 : 1), y0 + 1 + k, pz, BLOCK.ASHSTONE);
    }
  }
}

const BUILDERS = { castle, tower: watchtower, ruin, roost };

export function placeStructures(t, cells, cx, cz) {
  const w = new Writer(cells, cx, cz);
  const sites = [];
  for (const kind of Object.keys(KINDS)) {
    sites.push(...sitesIn(t, kind, w.x0 - TREE_MARGIN, w.z0 - TREE_MARGIN, w.x1 + TREE_MARGIN, w.z1 + TREE_MARGIN));
  }
  placeTrees(t, w, sites);
  for (const s of sites) {
    if (w.overlaps(s)) BUILDERS[s.kind](t, w, s);
  }
}

// Structures of one kind within radius of (x, z), nearest first. Pure function of the seed.
export function findStructures(t, kind, x, z, radius) {
  if (!KINDS[kind]) return [];
  return sitesIn(t, kind, x - radius, z - radius, x + radius, z + radius)
    .map((s) => ({ kind, x: s.x, y: s.y, z: s.z, d: Math.hypot(s.x - x, s.z - z) }))
    .filter((s) => s.d <= radius)
    .sort((a, b) => a.d - b.d)
    .map(({ d, ...s }) => s);
}
