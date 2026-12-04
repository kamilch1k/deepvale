// What a mob can see and how lit its spot is. Light is not stored in the world, so lightAt floods
// sky and block light over a small box around the query, with the same opacity rules as the mesher.
import { BLOCKS } from '../blocks/registry.js';
import { HEIGHT, MAX_LIGHT, ID_MASK } from '../world/constants.js';
import { OPACITY, EMISSION } from '../world/lighting.js';

// Light travels at most MAX_LIGHT cells, but a smaller box is plenty to tell lit from dark.
const REACH = 6;
const SIDE = REACH * 2 + 1;
const AREA = SIDE * SIDE;
const CELLS = AREA * SIDE;
const SIGHT_STEP = 0.3;

const ids = new Uint16Array(CELLS);
const sky = new Uint8Array(CELLS);
const block = new Uint8Array(CELLS);
// A cell re-enters the queue only when its light rises, so at most MAX_LIGHT times.
const queue = new Int32Array(CELLS * MAX_LIGHT);
let tail = 0;

const SEES_THROUGH = new Uint8Array(ID_MASK + 1);
for (const b of BLOCKS) SEES_THROUGH[b.id] = !b.solid || b.render !== 'opaque' ? 1 : 0;

function load(world, x0, y0, z0) {
  for (let y = 0; y < SIDE; y++) {
    for (let z = 0; z < SIDE; z++) {
      for (let x = 0; x < SIDE; x++) ids[x + z * SIDE + y * AREA] = world.getId(x0 + x, y0 + y, z0 + z);
    }
  }
}

// Light at the top of a column of the box: full if nothing absorbs it on the way down from the sky.
function skyAbove(world, x, yTop, z) {
  let level = MAX_LIGHT;
  for (let y = HEIGHT - 1; y > yTop && level > 0; y--) {
    const op = OPACITY[world.getId(x, y, z)];
    if (op) level = Math.max(0, level - op);
  }
  return level;
}

function spread(light, n, l) {
  const op = OPACITY[ids[n]];
  const nl = l - 1 - op;
  if (op < MAX_LIGHT && nl > light[n]) {
    light[n] = nl;
    queue[tail++] = n;
  }
}

function flood(light) {
  let head = 0;
  while (head < tail) {
    const i = queue[head++];
    const l = light[i];
    if (l <= 1) continue;
    const x = i % SIDE;
    const z = Math.floor(i / SIDE) % SIDE;
    const y = Math.floor(i / AREA);
    if (x > 0) spread(light, i - 1, l);
    if (x < SIDE - 1) spread(light, i + 1, l);
    if (z > 0) spread(light, i - SIDE, l);
    if (z < SIDE - 1) spread(light, i + SIDE, l);
    if (y > 0) spread(light, i - AREA, l);
    if (y < SIDE - 1) spread(light, i + AREA, l);
  }
}

function seedSky(world, x0, y0, z0) {
  sky.fill(0);
  tail = 0;
  for (let z = 0; z < SIDE; z++) {
    for (let x = 0; x < SIDE; x++) {
      let level = skyAbove(world, x0 + x, y0 + SIDE - 1, z0 + z);
      for (let y = SIDE - 1; y >= 0 && level > 0; y--) {
        const i = x + z * SIDE + y * AREA;
        const op = OPACITY[ids[i]];
        if (op) level = Math.max(0, level - op);
        sky[i] = level;
        if (level > 1) queue[tail++] = i;
      }
    }
  }
}

function seedBlock() {
  block.fill(0);
  tail = 0;
  for (let i = 0; i < CELLS; i++) {
    const e = EMISSION[ids[i]];
    if (e) {
      block[i] = e;
      queue[tail++] = i;
    }
  }
}

/** Sky and block light (0..15 each) in the cell holding (x, y, z). */
export function lightAt(world, x, y, z, out = { sky: 0, block: 0 }) {
  const bx = Math.floor(x);
  const by = Math.floor(y);
  const bz = Math.floor(z);
  const x0 = bx - REACH;
  const y0 = by - REACH;
  const z0 = bz - REACH;
  load(world, x0, y0, z0);
  seedSky(world, x0, y0, z0);
  flood(sky);
  seedBlock();
  flood(block);
  const centre = REACH + REACH * SIDE + REACH * AREA;
  out.sky = sky[centre];
  out.block = block[centre];
  return out;
}

/** True when no opaque block lies on the segment from a to b. */
export function sightClear(world, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const len = Math.hypot(dx, dy, dz);
  const steps = Math.ceil(len / SIGHT_STEP);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (!SEES_THROUGH[world.getId(a.x + dx * t, a.y + dy * t, a.z + dz * t)]) return false;
  }
  return true;
}
