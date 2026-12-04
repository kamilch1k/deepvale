// World generation check without a browser: times generate + light + mesh for a 5x5 chunk area,
// prints vertex counts and a block histogram, and writes pictures to shots/:
//   world_map.png    top-down biome / height map with structures marked
//   world_slice.png  vertical slice through a row of chunks (caves, ores, water, lava)
//   world_castle.png top-down of real generated blocks around the nearest castle ruin,
//   world_castle_slice.png and a vertical section through its middle
// Usage: node tools/world_check.mjs [--seed 7] [--map 1536]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { BLOCKS } from '../src/blocks/registry.js';
import { CHUNK, HEIGHT, SEA_LEVEL, index } from '../src/world/constants.js';
import { generateChunk, getTerrain, BIOME, SNOW_LINE } from '../src/world/generator.js';
import { findStructures } from '../src/world/structures.js';
import { meshChunk } from '../src/world/mesher.js';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : fallback;
};
const SEED = arg('seed', 7);
const MAP_BLOCKS = arg('map', 1536);
const MAP_PX = 512;
const AREA = 2;
const SLICE_CHUNKS = 24;
const SLICE_SCALE = 3;
const CASTLE_SEARCH = 3000;
const CASTLE_SPAN = 6;
// The keep stands towards the back of the courtyard, so cut a little off-centre.
const CASTLE_SLICE_OFFSET = 6;
const OUT = path.resolve('shots');

const COLORS = {
  STONE: [125, 125, 122], DIRT: [121, 85, 58], GRASS: [92, 132, 60], SAND: [214, 199, 148], GRAVEL: [140, 134, 128],
  SNOW: [240, 244, 248], OAK_LOG: [96, 72, 46], OAK_LEAVES: [52, 98, 38], PINE_LOG: [80, 60, 42],
  PINE_NEEDLES: [36, 72, 46], WATER: [48, 92, 150], LAVA: [240, 110, 20], COAL_ORE: [30, 30, 30],
  IRON_ORE: [196, 150, 120], GOLD_ORE: [236, 200, 60], SKY_GEM_ORE: [80, 220, 240], BEDROCK: [40, 40, 44],
  DEEPSTONE: [78, 78, 86], SANDSTONE: [200, 180, 130], MUD: [86, 70, 56], ICE: [170, 210, 240],
  TALL_GRASS: [104, 150, 66], POPPY: [200, 40, 40], BUTTERCUP: [230, 210, 50], STONE_BRICKS: [150, 150, 150],
  MOSSY_BRICKS: [110, 130, 100], CASTLE_WALL: [170, 160, 140], COBBLESTONE: [115, 115, 115],
  MOSSY_COBBLESTONE: [95, 115, 90], PLANKS: [160, 120, 75], ASHSTONE: [58, 52, 52], DARK_TIMBER: [60, 44, 30],
  STONE_BRICK_STAIRS: [150, 150, 150], STONE_BRICK_SLAB: [150, 150, 150],
};
const PALETTE = BLOCKS.map((b) => COLORS[b.name.toUpperCase().replace(/[^A-Z0-9]+/g, '_')] ?? [255, 0, 255]);
const BIOME_COLORS = {
  [BIOME.LAKE]: [40, 80, 140], [BIOME.RIVER]: [50, 100, 170], [BIOME.BEACH]: [214, 199, 148],
  [BIOME.PLAINS]: [120, 160, 70], [BIOME.FOREST]: [60, 110, 45], [BIOME.PINE]: [45, 85, 60],
  [BIOME.MOUNTAIN]: [130, 125, 118], [BIOME.DESERT]: [220, 195, 130], [BIOME.SWAMP]: [80, 95, 60],
};
const MARKS = { castle: [220, 30, 30], tower: [255, 150, 0], ruin: [150, 90, 40], roost: [170, 40, 200] };

function writePng(file, width, height, rgb) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    Buffer.from(rgb.buffer, rgb.byteOffset + y * width * 3, width * 3).copy(raw, y * (width * 3 + 1) + 1);
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  fs.writeFileSync(file, Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]));
  console.log(`wrote ${file}`);
}

const put = (img, w, x, y, c, k = 1) => {
  const i = (x + y * w) * 3;
  img[i] = Math.min(255, c[0] * k);
  img[i + 1] = Math.min(255, c[1] * k);
  img[i + 2] = Math.min(255, c[2] * k);
};

function timeArea() {
  const cells = new Map();
  const genTimes = [];
  for (let cz = -AREA; cz <= AREA; cz++) {
    for (let cx = -AREA; cx <= AREA; cx++) {
      const t0 = performance.now();
      cells.set(`${cx},${cz}`, generateChunk(SEED, cx, cz));
      genTimes.push(performance.now() - t0);
    }
  }
  const meshTimes = [];
  const verts = { opaque: 0, cutout: 0, water: 0 };
  for (let cz = 1 - AREA; cz < AREA; cz++) {
    for (let cx = 1 - AREA; cx < AREA; cx++) {
      const nine = [];
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) nine.push(cells.get(`${cx + dx},${cz + dz}`));
      const t0 = performance.now();
      const m = meshChunk(cx, cz, nine);
      meshTimes.push(performance.now() - t0);
      for (const k of Object.keys(verts)) verts[k] += m[k] ? m[k].position.length / 3 : 0;
    }
  }
  const stat = (a) => `avg ${(a.reduce((s, v) => s + v, 0) / a.length).toFixed(2)} ms, max ${Math.max(...a).toFixed(2)} ms`;
  // The first chunk pays for JIT warm-up; the rest show the steady cost.
  console.log(`seed ${SEED}: generate ${genTimes.length} chunks: ${stat(genTimes.slice(1))} (first ${genTimes[0].toFixed(1)} ms)`);
  console.log(`mesh ${meshTimes.length} chunks: ${stat(meshTimes.slice(1))} (first ${meshTimes[0].toFixed(1)} ms)`);
  const n = meshTimes.length;
  console.log(`vertices per chunk: opaque ${(verts.opaque / n) | 0}, cutout ${(verts.cutout / n) | 0}, water ${(verts.water / n) | 0}`);
  const hist = new Map();
  for (const c of cells.values()) for (const raw of c) hist.set(raw & 0x3ff, (hist.get(raw & 0x3ff) ?? 0) + 1);
  const rows = [...hist].sort((a, b) => b[1] - a[1]).map(([id, count]) => `${BLOCKS[id].name} ${count}`);
  console.log(`blocks: ${rows.join(', ')}`);
}

function mapImage() {
  const t = getTerrain(SEED);
  const step = MAP_BLOCKS / MAP_PX;
  const half = MAP_BLOCKS / 2;
  const heights = new Float32Array((MAP_PX + 1) * (MAP_PX + 1));
  const img = new Uint8Array(MAP_PX * MAP_PX * 3);
  const biomeCount = new Map();
  for (let py = 0; py <= MAP_PX; py++) {
    for (let px = 0; px <= MAP_PX; px++) {
      const col = t.column(Math.floor(px * step - half), Math.floor(py * step - half));
      heights[px + py * (MAP_PX + 1)] = col.height;
      if (px === MAP_PX || py === MAP_PX) continue;
      biomeCount.set(col.biome, (biomeCount.get(col.biome) ?? 0) + 1);
      let c = BIOME_COLORS[col.biome];
      if (col.height >= SNOW_LINE) c = [240, 244, 248];
      if (col.height < SEA_LEVEL) {
        const depth = Math.min(1, (SEA_LEVEL - col.height) / 20);
        c = [40 * (1 - depth) + 15, 90 * (1 - depth) + 35, 150 - 40 * depth];
      }
      put(img, MAP_PX, px, py, c);
    }
  }
  for (let py = 0; py < MAP_PX; py++) {
    for (let px = 0; px < MAP_PX; px++) {
      const h = heights[px + py * (MAP_PX + 1)];
      if (h < SEA_LEVEL) continue;
      const dx = heights[px + 1 + py * (MAP_PX + 1)] - h;
      const dy = heights[px + (py + 1) * (MAP_PX + 1)] - h;
      const shade = Math.max(0.45, Math.min(1.35, 1 + (-dx - dy) * 0.12 / step) * (0.75 + h / 400));
      const i = (px + py * MAP_PX) * 3;
      for (let k = 0; k < 3; k++) img[i + k] = Math.min(255, img[i + k] * shade);
    }
  }
  const counts = {};
  for (const kind of Object.keys(MARKS)) {
    const found = findStructures(t, kind, 0, 0, half);
    counts[kind] = found.length;
    for (const s of found) {
      const px = Math.round((s.x + half) / step);
      const py = Math.round((s.z + half) / step);
      for (let d = -3; d <= 3; d++) {
        for (const [x, y] of [[px + d, py - 3], [px + d, py + 3], [px - 3, py + d], [px + 3, py + d]]) {
          if (x >= 0 && y >= 0 && x < MAP_PX && y < MAP_PX) put(img, MAP_PX, x, y, MARKS[kind]);
        }
      }
    }
  }
  const total = MAP_PX * MAP_PX;
  const names = Object.fromEntries(Object.entries(BIOME).map(([k, v]) => [v, k]));
  console.log(`biomes: ${[...biomeCount].sort((a, b) => b[1] - a[1]).map(([b, n]) => `${names[b]} ${((n / total) * 100).toFixed(1)}%`).join(', ')}`);
  console.log(`structures within ${half} blocks: ${JSON.stringify(counts)}`);
  writePng(path.join(OUT, 'world_map.png'), MAP_PX, MAP_PX, img);
}

// Vertical x/y section at world z through `chunks` chunks starting at chunk column cx0.
function sliceImage(file, cx0, chunks, worldZ) {
  const w = chunks * CHUNK;
  const cz = Math.floor(worldZ / CHUNK);
  const lz = worldZ - cz * CHUNK;
  const img = new Uint8Array(w * SLICE_SCALE * HEIGHT * SLICE_SCALE * 3);
  let air = 0;
  let underground = 0;
  for (let c = 0; c < chunks; c++) {
    const cells = generateChunk(SEED, cx0 + c, cz);
    for (let lx = 0; lx < CHUNK; lx++) {
      let surface = HEIGHT - 1;
      while (surface > 0 && !BLOCKS[cells[index(lx, surface, lz)] & 0x3ff].solid) surface--;
      for (let y = 0; y < HEIGHT; y++) {
        const id = cells[index(lx, y, lz)] & 0x3ff;
        if (y < surface - 8) {
          underground++;
          if (!id) air++;
        }
        const col = id ? PALETTE[id] : y > surface ? [150, 190, 230] : [12, 12, 16];
        for (let sy = 0; sy < SLICE_SCALE; sy++) {
          for (let sx = 0; sx < SLICE_SCALE; sx++) {
            put(img, w * SLICE_SCALE, (c * CHUNK + lx) * SLICE_SCALE + sx, (HEIGHT - 1 - y) * SLICE_SCALE + sy, col);
          }
        }
      }
    }
  }
  console.log(`${file}: ${((air / underground) * 100).toFixed(1)}% of deep underground is cave air`);
  writePng(path.join(OUT, file), w * SLICE_SCALE, HEIGHT * SLICE_SCALE, img);
}

function castleImage() {
  const t = getTerrain(SEED);
  const [castle] = findStructures(t, 'castle', 0, 0, CASTLE_SEARCH);
  if (!castle) {
    console.log(`no castle within ${CASTLE_SEARCH} blocks`);
    return;
  }
  console.log(`nearest castle at ${castle.x}, ${castle.y}, ${castle.z}`);
  const ccx = Math.floor(castle.x / CHUNK) - CASTLE_SPAN / 2;
  const ccz = Math.floor(castle.z / CHUNK) - CASTLE_SPAN / 2;
  const size = CASTLE_SPAN * CHUNK;
  const scale = 4;
  const img = new Uint8Array(size * scale * size * scale * 3);
  for (let cz = 0; cz < CASTLE_SPAN; cz++) {
    for (let cx = 0; cx < CASTLE_SPAN; cx++) {
      const cells = generateChunk(SEED, ccx + cx, ccz + cz);
      for (let lz = 0; lz < CHUNK; lz++) {
        for (let lx = 0; lx < CHUNK; lx++) {
          let y = HEIGHT - 1;
          while (y > 0 && !(cells[index(lx, y, lz)] & 0x3ff)) y--;
          const id = cells[index(lx, y, lz)] & 0x3ff;
          const k = 0.55 + ((y - castle.y + 6) / 24) * 0.7;
          for (let s = 0; s < scale * scale; s++) {
            put(img, size * scale, (cx * CHUNK + lx) * scale + (s % scale), (cz * CHUNK + lz) * scale + Math.floor(s / scale), PALETTE[id], k);
          }
        }
      }
    }
  }
  writePng(path.join(OUT, 'world_castle.png'), size * scale, size * scale, img);
  sliceImage('world_castle_slice.png', ccx, CASTLE_SPAN, castle.z + CASTLE_SLICE_OFFSET);
}

fs.mkdirSync(OUT, { recursive: true });
timeArea();
mapImage();
sliceImage('world_slice.png', -SLICE_CHUNKS / 2, SLICE_CHUNKS, 8);
castleImage();
