// Terrain generation: a pure function of (seed, cx, cz) so workers and the main thread agree.
// Height comes from layered continentalness / erosion / mountain-ridge noise, carved by river valleys.
import { Noise } from '../core/noise.js';
import { Rng, hash2, hashInt } from '../core/rng.js';
import { BLOCK } from '../blocks/registry.js';
import { CHUNK, HEIGHT, SEA_LEVEL, CHUNK_VOLUME } from './constants.js';
import { placeStructures } from './structures.js';

export const BIOME = {
  LAKE: 0, RIVER: 1, BEACH: 2, PLAINS: 3, FOREST: 4, PINE: 5, MOUNTAIN: 6, DESERT: 7, SWAMP: 8,
};

const LAYER = CHUNK * CHUNK;
const MIN_HEIGHT = 4;
const MAX_HEIGHT = HEIGHT - 6;
const PEAK_KNEE = 100;

// Continentalness -> base height (piecewise linear): deep lakes, shore, lowland, upland.
const CONT_SPLINE = [
  [-1, 16], [-0.45, 25], [-0.2, 34], [-0.08, 38.5], [0, 41.5], [0.12, 45], [0.35, 51], [0.7, 58], [1, 64],
];
const CONT_SCALE = 900;
const CONT_BIAS = 0.36;
const WARP_SCALE = 260;
const WARP_AMP = 70;
const EROSION_SCALE = 620;
const HILL_SCALE = 170;
const HILL_AMP_ROUGH = 26;
const HILL_AMP_FLAT = 4;
const MOUNTAIN_MASK_SCALE = 1250;
const MOUNTAIN_MASK_LO = 0.49;
const MOUNTAIN_MASK_HI = 0.63;
const RIDGE_SCALE = 300;
const MOUNTAIN_HEIGHT = 74;
const MOUNTAIN_LIFT = 18;
const DETAIL_SCALE = 60;
const DETAIL_AMP = 1.0;
const RIVER_SCALE = 1100;
const RIVER_WIDTH = 0.022;
const RIVER_VALLEY = 0.1;
const RIVER_BED = SEA_LEVEL - 4;
const VALLEY_KEEP = 0.3;
const CLIMATE_SCALE = 1500;
const LAPSE_RATE = 0.013;
const DUNE_AMP = 5;
const SWAMP_AMP = 1.7;

export const SNOW_LINE = 95;
const SNOW_JITTER = 4;
const ROCK_LINE = 84;
const CLIFF_SLOPE = 4;
const MOUNTAIN_CLIFF_SLOPE = 3;
const DEEP_Y = 24;
const BEACH_TOP = SEA_LEVEL + 1;
const SAND_FLOOR_DEPTH = 5;

// Caves: noise sampled on a coarse grid and trilinearly interpolated (CAVE_CELL blocks per step).
const CAVE_CELL = 4;
const CAVE_GX = CHUNK / CAVE_CELL + 1;
const CAVE_GY = HEIGHT / CAVE_CELL + 1;
const CHEESE_XZ = 78;
const CHEESE_Y = 34;
const CHEESE_T = 0.36;
const CHEESE_DEEP_BONUS = 0.05;
const SPAG_XZ = 62;
const SPAG_Y = 38;
const SPAG_T = 0.0055;
const CRUST = 7;
const WATER_CRUST = 11;
const OPEN_SCALE = 140;
const OPEN_T = 0.5;
const RAVINE_SCALE = 300;
const RAVINE_W = 0.03;
const RAVINE_GATE_SCALE = 700;
const RAVINE_GATE_T = 0.35;
const LAVA_Y = 9;
const AQUIFER_SCALE = 160;
const AQUIFER_T = 0.35;
const AQUIFER_TOP = 32;

// Ore veins per chunk: [block, veins, min size, max size, min y, max y].
const ORES = [
  [BLOCK.COAL_ORE, 18, 6, 14, 8, 100],
  [BLOCK.IRON_ORE, 11, 4, 9, 5, 64],
  [BLOCK.GOLD_ORE, 4, 3, 7, 3, 32],
  [BLOCK.SKY_GEM_ORE, 1, 2, 4, 2, 16],
  [BLOCK.GRAVEL, 4, 14, 30, 10, 90],
  [BLOCK.DIRT, 3, 14, 30, 30, 100],
];
const GEM_CHANCE = 0.45;

const GRASS_CHANCE = [0, 0, 0, 0.5, 0.28, 0.1, 0.14, 0, 0.4];
// Tall grass grows in drifts: none where the meadow noise is low, thick where it is high.
const MEADOW_SCALE = 40;
const MEADOW_RANGE = [-0.15, 0.45];
const FLOWER_SCALE = 16;
const FLOWER_T = 0.45;
const FLOWER_CHANCE = 0.38;

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;

function spline(points, x) {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i];
    if (x <= x1) {
      const [x0, y0] = points[i - 1];
      return lerp(y0, y1, (x - x0) / (x1 - x0));
    }
  }
  return points[points.length - 1][1];
}

// All the noise fields of one seed. column() reuses one result object: copy what you need.
class Terrain {
  constructor(seed) {
    const noise = (k) => new Noise(hashInt(seed, k));
    this.seed = seed;
    this.warp = noise(1);
    this.cont = noise(2);
    this.erosion = noise(3);
    this.hills = noise(4);
    this.mountainMask = noise(5);
    this.ridge = noise(6);
    this.detail = noise(7);
    this.river = noise(8);
    this.temp = noise(9);
    this.humid = noise(10);
    this.cheese = noise(11);
    this.spagA = noise(12);
    this.spagB = noise(13);
    this.ravine = noise(14);
    this.open = noise(15);
    this.aquifer = noise(16);
    this.flora = noise(17);
    this.col = { height: 0, biome: 0, temp: 0, humid: 0, mountain: 0, river: 0 };
  }

  column(x, z) {
    const wx = x + this.warp.noise2(x / WARP_SCALE, z / WARP_SCALE) * WARP_AMP;
    const wz = z + this.warp.noise2((x + 9100) / WARP_SCALE, (z - 4700) / WARP_SCALE) * WARP_AMP;
    const c = Math.max(-1, Math.min(1, this.cont.fbm2(wx / CONT_SCALE, wz / CONT_SCALE, 4) * 1.6 + CONT_BIAS));
    const e = smoothstep(-0.45, 0.45, this.erosion.fbm2(wx / EROSION_SCALE, wz / EROSION_SCALE, 3));
    const inland = smoothstep(-0.12, 0.2, c);

    let h = spline(CONT_SPLINE, c);
    h += this.hills.fbm2(wx / HILL_SCALE, wz / HILL_SCALE, 4) * lerp(HILL_AMP_ROUGH, HILL_AMP_FLAT, e) * inland;

    const m01 = this.mountainMask.fbm2(x / MOUNTAIN_MASK_SCALE, z / MOUNTAIN_MASK_SCALE, 3) * 0.5 + 0.5;
    const mountain = smoothstep(MOUNTAIN_MASK_LO, MOUNTAIN_MASK_HI, m01) * inland * (1 - 0.45 * e);
    if (mountain > 0) {
      const r = this.ridge.ridged2(x / RIDGE_SCALE, z / RIDGE_SCALE, 5);
      h += (r * r * MOUNTAIN_HEIGHT + MOUNTAIN_LIFT) * mountain;
    }

    const temp = this.temp.fbm2(x / CLIMATE_SCALE, z / CLIMATE_SCALE, 2) * 1.7;
    const humid = this.humid.fbm2(x / CLIMATE_SCALE, z / CLIMATE_SCALE, 2) * 1.7;
    const desert = smoothstep(0.22, 0.42, temp) * smoothstep(0.02, -0.2, humid) * inland * (1 - mountain);
    if (desert > 0) {
      const dune = 1 - Math.abs(this.detail.noise2(x / 34, z / 58));
      h = lerp(h, SEA_LEVEL + 5 + (h - SEA_LEVEL - 5) * 0.35 + dune * dune * DUNE_AMP, desert);
    }
    const swamp = smoothstep(0.22, 0.42, humid) * smoothstep(0.35, 0.65, e) * smoothstep(SEA_LEVEL + 12, SEA_LEVEL + 4, h);
    if (swamp > 0) {
      h = lerp(h, SEA_LEVEL + 0.8 + this.detail.fbm2(x / 40, z / 40, 2) * SWAMP_AMP, swamp);
    }

    const rv = Math.abs(this.river.fbm2(wx / RIVER_SCALE, wz / RIVER_SCALE, 3));
    const strength = (1 - 0.6 * mountain) * smoothstep(-0.15, 0.05, c);
    const valley = (1 - smoothstep(0, RIVER_VALLEY, rv)) * strength;
    const channel = (1 - smoothstep(RIVER_WIDTH * 0.45, RIVER_WIDTH, rv)) * strength;
    if (valley > 0) {
      const floor = SEA_LEVEL + 2 + (h - SEA_LEVEL - 2) * VALLEY_KEEP;
      h = lerp(h, Math.min(h, floor), valley * valley);
      h = lerp(h, Math.min(h, RIVER_BED), channel);
    }

    h += this.detail.fbm2(x / DETAIL_SCALE, z / DETAIL_SCALE, 2) * DETAIL_AMP;
    // Ease the highest peaks toward the build limit instead of flattening them against it.
    if (h > PEAK_KNEE) h = PEAK_KNEE + (MAX_HEIGHT - PEAK_KNEE) * Math.tanh((h - PEAK_KNEE) / (MAX_HEIGHT - PEAK_KNEE));
    const height = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.floor(h)));
    const cold = temp - Math.max(0, height - 64) * LAPSE_RATE;

    let biome;
    if (height < SEA_LEVEL) biome = channel > 0.3 ? BIOME.RIVER : BIOME.LAKE;
    else if (swamp > 0.5) biome = BIOME.SWAMP;
    else if (desert > 0.5) biome = BIOME.DESERT;
    else if (height <= BEACH_TOP && (c < 0.06 || valley > 0.5)) biome = BIOME.BEACH;
    else if (mountain > 0.3 && height > 74) biome = BIOME.MOUNTAIN;
    else if (cold < -0.45) biome = BIOME.PINE;
    else if (humid > -0.05) biome = BIOME.FOREST;
    else biome = BIOME.PLAINS;

    const out = this.col;
    out.height = height;
    out.biome = biome;
    out.temp = cold;
    out.humid = humid;
    out.mountain = mountain;
    out.river = channel;
    return out;
  }

  height(x, z) {
    return this.column(x, z).height;
  }

  // True where no cave or ravine can break through the surface (safe ground for trees and buildings).
  caveSafe(x, z) {
    return this.open.noise2(x / OPEN_SCALE, z / OPEN_SCALE) <= OPEN_T && !this.ravineGate(x, z);
  }

  ravineGate(x, z) {
    return this.ravine.noise2(x / RAVINE_GATE_SCALE + 300, z / RAVINE_GATE_SCALE) > RAVINE_GATE_T;
  }
}

const terrains = new Map();
export function getTerrain(seed) {
  let t = terrains.get(seed);
  if (!t) {
    t = new Terrain(seed);
    terrains.set(seed, t);
  }
  return t;
}

// Per-chunk scratch, reused between calls (one chunk at a time per worker).
const PAD = CHUNK + 2;
const heights = new Int16Array(PAD * PAD);
const biomes = new Uint8Array(LAYER);
const temps = new Float32Array(LAYER);
const caveCheese = new Float32Array(CAVE_GX * CAVE_GX * CAVE_GY);
const caveA = new Float32Array(caveCheese.length);
const caveB = new Float32Array(caveCheese.length);

function sampleColumns(t, cx, cz) {
  for (let pz = 0; pz < PAD; pz++) {
    for (let px = 0; px < PAD; px++) {
      const col = t.column(cx * CHUNK + px - 1, cz * CHUNK + pz - 1);
      heights[px + pz * PAD] = col.height;
      if (px >= 1 && px <= CHUNK && pz >= 1 && pz <= CHUNK) {
        const i = px - 1 + (pz - 1) * CHUNK;
        biomes[i] = col.biome;
        temps[i] = col.temp;
      }
    }
  }
}

function slopeAt(lx, lz) {
  const i = lx + 1 + (lz + 1) * PAD;
  const h = heights[i];
  return Math.max(
    Math.abs(h - heights[i - 1]), Math.abs(h - heights[i + 1]),
    Math.abs(h - heights[i - PAD]), Math.abs(h - heights[i + PAD]),
  );
}

function minNeighbour(lx, lz) {
  const i = lx + 1 + (lz + 1) * PAD;
  return Math.min(heights[i - 1], heights[i + 1], heights[i - PAD], heights[i + PAD]);
}

// [top, under] blocks of a dry or flooded column; also colours the far terrain (render/farTerrain.js).
export function surfaceBlocks(biome, h, slope, wx, wz, seed) {
  const r = hash2(seed, wx, wz);
  const snowLine = SNOW_LINE + (r - 0.5) * SNOW_JITTER;
  if (h >= snowLine) return slope >= CLIFF_SLOPE + 2 ? [BLOCK.STONE, BLOCK.STONE] : [BLOCK.SNOW, BLOCK.SNOW];
  if (h < SEA_LEVEL) {
    if (biome === BIOME.SWAMP) return [BLOCK.MUD, BLOCK.DIRT];
    if (h >= SEA_LEVEL - SAND_FLOOR_DEPTH) return [BLOCK.SAND, BLOCK.SAND];
    return r < 0.55 ? [BLOCK.GRAVEL, BLOCK.GRAVEL] : [BLOCK.DIRT, BLOCK.DIRT];
  }
  const cliff = biome === BIOME.MOUNTAIN ? MOUNTAIN_CLIFF_SLOPE : CLIFF_SLOPE;
  if (slope >= cliff) return r < 0.2 ? [BLOCK.GRAVEL, BLOCK.STONE] : [BLOCK.STONE, BLOCK.STONE];
  switch (biome) {
    case BIOME.BEACH:
    case BIOME.RIVER:
      return [BLOCK.SAND, BLOCK.SAND];
    case BIOME.DESERT:
      return [BLOCK.SAND, BLOCK.SANDSTONE];
    case BIOME.SWAMP:
      return r < 0.45 ? [BLOCK.MUD, BLOCK.MUD] : [BLOCK.GRASS, BLOCK.MUD];
    case BIOME.MOUNTAIN:
      if (h > ROCK_LINE) return r < 0.15 ? [BLOCK.GRAVEL, BLOCK.STONE] : [BLOCK.STONE, BLOCK.STONE];
      return [BLOCK.GRASS, BLOCK.DIRT];
    default:
      return [BLOCK.GRASS, BLOCK.DIRT];
  }
}

function fillColumns(cells, t, cx, cz) {
  const seed = t.seed;
  for (let lz = 0; lz < CHUNK; lz++) {
    for (let lx = 0; lx < CHUNK; lx++) {
      const wx = cx * CHUNK + lx;
      const wz = cz * CHUNK + lz;
      const i = lx + lz * CHUNK;
      const h = heights[lx + 1 + (lz + 1) * PAD];
      const biome = biomes[i];
      const [top, under] = surfaceBlocks(biome, h, slopeAt(lx, lz), wx, wz, seed);
      const soil = 3 + Math.floor(hash2(seed + 1, wx, wz) * 3);
      const deep = DEEP_Y + Math.round((hash2(seed + 2, wx >> 2, wz >> 2) - 0.5) * 6);
      const sandstone = biome === BIOME.DESERT ? soil + 6 : 0;
      for (let y = 0; y <= h; y++) {
        let id;
        if (y === h) id = top;
        else if (y > h - soil) id = under;
        else if (y > h - sandstone) id = BLOCK.SANDSTONE;
        else id = y < deep ? BLOCK.DEEPSTONE : BLOCK.STONE;
        cells[i + y * LAYER] = id;
      }
      const frozen = temps[i] < -0.55;
      for (let y = h + 1; y < SEA_LEVEL; y++) {
        cells[i + y * LAYER] = frozen && y === SEA_LEVEL - 1 ? BLOCK.ICE : BLOCK.WATER;
      }
      cells[i] = BLOCK.BEDROCK;
      if (hash2(seed + 3, wx, wz) < 0.6) cells[i + LAYER] = BLOCK.BEDROCK;
      if (hash2(seed + 4, wx, wz) < 0.25) cells[i + 2 * LAYER] = BLOCK.BEDROCK;
    }
  }
}

function placeOres(cells, seed, cx, cz) {
  for (let k = 0; k < ORES.length; k++) {
    const [id, veins, minSize, maxSize, minY, maxY] = ORES[k];
    const rng = new Rng(hashInt(seed, cx, cz, 100 + k));
    if (id === BLOCK.SKY_GEM_ORE && !rng.chance(GEM_CHANCE)) continue;
    for (let v = 0; v < veins; v++) {
      let x = rng.int(0, CHUNK - 1);
      let z = rng.int(0, CHUNK - 1);
      let y = rng.int(minY, maxY);
      const size = rng.int(minSize, maxSize);
      for (let s = 0; s < size; s++) {
        if (x >= 0 && x < CHUNK && z >= 0 && z < CHUNK && y > 2 && y < HEIGHT) {
          const i = x + z * CHUNK + y * LAYER;
          if (cells[i] === BLOCK.STONE || cells[i] === BLOCK.DEEPSTONE) cells[i] = id;
        }
        const dir = rng.int(0, 5);
        if (dir < 2) x += dir === 0 ? 1 : -1;
        else if (dir < 4) z += dir === 2 ? 1 : -1;
        else y += dir === 4 ? 1 : -1;
      }
    }
  }
}

function sampleCaveGrid(t, cx, cz, maxY) {
  const gyMax = Math.min(CAVE_GY - 1, Math.ceil(maxY / CAVE_CELL));
  for (let gy = 0; gy <= gyMax; gy++) {
    const y = gy * CAVE_CELL;
    for (let gz = 0; gz < CAVE_GX; gz++) {
      const wz = cz * CHUNK + gz * CAVE_CELL;
      for (let gx = 0; gx < CAVE_GX; gx++) {
        const wx = cx * CHUNK + gx * CAVE_CELL;
        const i = gx + gz * CAVE_GX + gy * CAVE_GX * CAVE_GX;
        caveCheese[i] = t.cheese.fbm3(wx / CHEESE_XZ, y / CHEESE_Y, wz / CHEESE_XZ, 2);
        caveA[i] = t.spagA.noise3(wx / SPAG_XZ, y / SPAG_Y, wz / SPAG_XZ);
        caveB[i] = t.spagB.noise3(wx / SPAG_XZ, y / SPAG_Y, wz / SPAG_XZ);
      }
    }
  }
}

function trilinear(grid, i, fx, fy, fz) {
  const sz = CAVE_GX;
  const sy = CAVE_GX * CAVE_GX;
  const a = grid[i] + (grid[i + 1] - grid[i]) * fx;
  const b = grid[i + sz] + (grid[i + sz + 1] - grid[i + sz]) * fx;
  const c = grid[i + sy] + (grid[i + sy + 1] - grid[i + sy]) * fx;
  const d = grid[i + sy + sz] + (grid[i + sy + sz + 1] - grid[i + sy + sz]) * fx;
  const lo = a + (b - a) * fz;
  return lo + (c + (d - c) * fz - lo) * fy;
}

function ravineFloor(t, wx, wz) {
  return 12 + Math.floor((t.ravine.noise2(wx / 90, wz / 90) + 1) * 6);
}

function carveCaves(cells, t, cx, cz) {
  let maxH = 0;
  for (let i = 0; i < heights.length; i++) maxH = Math.max(maxH, heights[i]);
  sampleCaveGrid(t, cx, cz, maxH + 1);
  for (let lz = 0; lz < CHUNK; lz++) {
    const gz = lz >> 2;
    const fz = (lz & 3) / CAVE_CELL;
    for (let lx = 0; lx < CHUNK; lx++) {
      const gx = lx >> 2;
      const fx = (lx & 3) / CAVE_CELL;
      const wx = cx * CHUNK + lx;
      const wz = cz * CHUNK + lz;
      const h = heights[lx + 1 + (lz + 1) * PAD];
      const wet = h < SEA_LEVEL + 2;
      const open = !wet && t.open.noise2(wx / OPEN_SCALE, wz / OPEN_SCALE) > OPEN_T;
      const spagTop = wet ? h - WATER_CRUST : open ? h : h - CRUST;
      const cheeseTop = wet ? h - WATER_CRUST : h - CRUST - 2;
      const rv = !wet && t.ravineGate(wx, wz) ? Math.abs(t.ravine.noise2(wx / RAVINE_SCALE, wz / RAVINE_SCALE)) : 1;
      const ravine = rv < RAVINE_W ? 1 - rv / RAVINE_W : 0;
      const rFloor = ravine > 0 ? ravineFloor(t, wx, wz) : HEIGHT;
      const aquifer = t.aquifer.noise2(wx / AQUIFER_SCALE, wz / AQUIFER_SCALE) > AQUIFER_T;
      const top = Math.max(spagTop, ravine > 0 ? h : 0);
      const col = lx + lz * CHUNK;
      for (let y = 3; y <= top; y++) {
        const ci = col + y * LAYER;
        const id = cells[ci];
        if (id === BLOCK.WATER || id === BLOCK.BEDROCK || id === BLOCK.ICE) continue;
        let carve = false;
        if (ravine > 0 && y > rFloor) {
          carve = ravine > lerp(0.9, 0.15, (y - rFloor) / Math.max(1, h - rFloor));
        }
        if (!carve) {
          const gi = gx + gz * CAVE_GX + (y >> 2) * CAVE_GX * CAVE_GX;
          const fy = (y & 3) / CAVE_CELL;
          const deep = smoothstep(55, 12, y);
          if (y <= cheeseTop && trilinear(caveCheese, gi, fx, fy, fz) > CHEESE_T - CHEESE_DEEP_BONUS * deep) {
            carve = true;
          } else if (y <= spagTop) {
            const a = trilinear(caveA, gi, fx, fy, fz);
            const b = trilinear(caveB, gi, fx, fy, fz);
            carve = a * a + b * b < SPAG_T * (1 + 0.8 * deep);
          }
        }
        if (!carve) continue;
        if (y <= LAVA_Y) cells[ci] = BLOCK.LAVA;
        else if (aquifer && y <= AQUIFER_TOP && y > LAVA_Y + 3 && y < h - CRUST) cells[ci] = BLOCK.WATER;
        else cells[ci] = 0;
      }
    }
  }
}

function placePlants(cells, t, cx, cz) {
  const seed = t.seed;
  for (let lz = 0; lz < CHUNK; lz++) {
    for (let lx = 0; lx < CHUNK; lx++) {
      const col = lx + lz * CHUNK;
      const h = heights[lx + 1 + (lz + 1) * PAD];
      if (h + 1 >= HEIGHT || cells[col + h * LAYER] !== BLOCK.GRASS || cells[col + (h + 1) * LAYER] !== 0) continue;
      const wx = cx * CHUNK + lx;
      const wz = cz * CHUNK + lz;
      const biome = biomes[col];
      const r = hash2(seed + 5, wx, wz);
      // Nothing on the lip of a step: plants there line up along the terrace edges.
      if (minNeighbour(lx, lz) < h) continue;
      const flowers = biome === BIOME.PLAINS || biome === BIOME.FOREST || biome === BIOME.MOUNTAIN;
      let id = 0;
      if (flowers && t.flora.noise2(wx / FLOWER_SCALE, wz / FLOWER_SCALE) > FLOWER_T && r < FLOWER_CHANCE) {
        id = t.flora.noise2(wx / 60 + 40, wz / 60) > 0 ? BLOCK.POPPY : BLOCK.BUTTERCUP;
      } else {
        const meadow = smoothstep(MEADOW_RANGE[0], MEADOW_RANGE[1], t.flora.noise2(wx / MEADOW_SCALE - 70, wz / MEADOW_SCALE));
        if (r < GRASS_CHANCE[biome] * meadow) id = BLOCK.TALL_GRASS;
      }
      if (id) cells[col + (h + 1) * LAYER] = id;
    }
  }
}

export function generateChunk(seed, cx, cz) {
  const t = getTerrain(seed);
  const cells = new Uint16Array(CHUNK_VOLUME);
  sampleColumns(t, cx, cz);
  fillColumns(cells, t, cx, cz);
  placeOres(cells, seed, cx, cz);
  carveCaves(cells, t, cx, cz);
  placePlants(cells, t, cx, cz);
  placeStructures(t, cells, cx, cz);
  return cells;
}
