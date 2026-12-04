// Sky and block light over a 3x3 chunk neighbourhood (48 x 48 x 128), flooded with a ring-buffer BFS.
// The volume is padded with one layer below (bedrock) and one above (open sky), so it is SPAN_Y tall:
// index = x + z * SPAN + (y + 1) * AREA for world-local y.
import { BLOCKS, BLOCK } from '../blocks/registry.js';
import { CHUNK, HEIGHT, MAX_LIGHT, ID_MASK } from './constants.js';

export const SPAN = CHUNK * 3;
export const SPAN_Y = HEIGHT + 2;
export const AREA = SPAN * SPAN;
export const VOLUME = AREA * SPAN_Y;

const OPAQUE = MAX_LIGHT;
const LEAF_ABSORB = 1;
const WATER_ABSORB = 2;
const QUEUE_BITS = 20;
const QUEUE_MASK = (1 << QUEUE_BITS) - 1;

// Light lost when passing through one block (OPAQUE stops it), and light each block emits.
export const OPACITY = new Uint8Array(ID_MASK + 1);
export const EMISSION = new Uint8Array(ID_MASK + 1);
for (const b of BLOCKS) {
  EMISSION[b.id] = b.light;
  if (b.shape === 'cube' && b.render === 'opaque') OPACITY[b.id] = OPAQUE;
  else if (b.sway && b.shape === 'cube') OPACITY[b.id] = LEAF_ABSORB;
  else if (b.render === 'water') OPACITY[b.id] = b.light ? OPAQUE : WATER_ABSORB;
  else if (b.id === BLOCK.ICE) OPACITY[b.id] = LEAF_ABSORB;
}

const queue = new Int32Array(1 << QUEUE_BITS);
const fullTop = new Int16Array(AREA);
const litLow = new Int16Array(AREA);
let tail = 0;

function visit(vol, light, n, l) {
  const op = OPACITY[vol[n] & ID_MASK];
  if (op >= OPAQUE) return;
  const nl = l - 1 - op;
  if (nl > light[n]) {
    light[n] = nl;
    queue[tail] = n;
    tail = (tail + 1) & QUEUE_MASK;
  }
}

function flood(vol, light, head) {
  while (head !== tail) {
    const i = queue[head];
    head = (head + 1) & QUEUE_MASK;
    const l = light[i];
    if (l <= 1) continue;
    const x = i % SPAN;
    const rest = (i - x) / SPAN;
    const z = rest % SPAN;
    const y = (rest - z) / SPAN;
    if (x > 0) visit(vol, light, i - 1, l);
    if (x < SPAN - 1) visit(vol, light, i + 1, l);
    if (z > 0) visit(vol, light, i - SPAN, l);
    if (z < SPAN - 1) visit(vol, light, i + SPAN, l);
    if (y > 0) visit(vol, light, i - AREA, l);
    if (y < SPAN_Y - 1) visit(vol, light, i + AREA, l);
  }
}

function push(i) {
  queue[tail] = i;
  tail = (tail + 1) & QUEUE_MASK;
}

// Sky light falls straight down at full strength until something absorbs it.
function skyColumns(vol, sky) {
  for (let c = 0; c < AREA; c++) {
    let level = MAX_LIGHT;
    let full = SPAN_Y;
    let low = SPAN_Y;
    for (let y = SPAN_Y - 1; y >= 0; y--) {
      const i = c + y * AREA;
      const op = OPACITY[vol[i] & ID_MASK];
      if (op) level = Math.max(0, level - op);
      if (level === 0) break;
      sky[i] = level;
      if (level === MAX_LIGHT) full = y;
      low = y;
    }
    fullTop[c] = full;
    litLow[c] = low;
  }
}

// Only lit cells beside a darker column can spread light sideways; seed just those.
function seedSky(sky) {
  for (let z = 0; z < SPAN; z++) {
    for (let x = 0; x < SPAN; x++) {
      const c = x + z * SPAN;
      let reach = 0;
      if (x > 0) reach = Math.max(reach, fullTop[c - 1]);
      if (x < SPAN - 1) reach = Math.max(reach, fullTop[c + 1]);
      if (z > 0) reach = Math.max(reach, fullTop[c - SPAN]);
      if (z < SPAN - 1) reach = Math.max(reach, fullTop[c + SPAN]);
      const end = Math.min(reach, SPAN_Y);
      for (let y = litLow[c]; y < end; y++) {
        const i = c + y * AREA;
        if (sky[i] > 1) push(i);
      }
    }
  }
}

export function computeLight(vol, sky, block) {
  sky.fill(0);
  block.fill(0);
  skyColumns(vol, sky);
  tail = 0;
  seedSky(sky);
  flood(vol, sky, 0);
  tail = 0;
  for (let i = 0; i < VOLUME; i++) {
    const e = EMISSION[vol[i] & ID_MASK];
    if (e) {
      block[i] = e;
      push(i);
    }
  }
  flood(vol, block, 0);
}
