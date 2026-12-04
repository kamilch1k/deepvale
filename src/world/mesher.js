// Chunk meshing: culled faces with per-vertex AO and smooth light, split into opaque / cutout / water buffers.
// Runs in the worker on a padded 48 x 48 x 130 volume (see lighting.js) so neighbours are always readable.
import { BLOCKS, BLOCK, faceTexture } from '../blocks/registry.js';
import { CHUNK, HEIGHT, ID_MASK, STATE_SHIFT, MAX_LIGHT, LOG_BARK, LOG_AXIS_MASK, LIQUID_DEPTH_CELLS } from './constants.js';
import { SPAN, AREA, VOLUME, OPACITY, computeLight } from './lighting.js';
import { hashInt } from '../core/rng.js';
import { GeometryBuffer } from './meshBuffer.js';

const SHAPES = { none: 0, cube: 1, cross: 2, torch: 3, slab: 4, stairs: 5, liquid: 6, vine: 7 };
const RENDERS = { opaque: 0, cutout: 1, water: 2 };
const LIGHT_TO_BYTE = 17;
const AO_TO_BYTE = 85;
const LIQUID_TOP = 0.875;
const PLANT_BASE_AO = 2;
const PLANT_JITTER = 0.22;
// Plant card height in blocks (cards are square, so width follows); the sprite art is drawn square.
const PLANT_SIZE = { [BLOCK.TALL_GRASS]: 0.72, [BLOCK.POPPY]: 0.5, [BLOCK.BUTTERCUP]: 0.42 };
const PLANT_SIZE_JITTER = 0.25;
// Leaf faces are pushed out and enlarged a little, each by its own amount, so canopies read as
// overlapping sprays with a ragged outline instead of a stack of cubes.
const LEAF_PUFF = [0.08, 0.4];
const LEAF_SPREAD = 1.5;
// Each spray's shading normal is tilted at random (and a little skyward) so faces don't light as panels.
const LEAF_TILT = 0.55;
const LEAF_LIFT = 0.3;
const LEAF_N = new Float32Array(3);
// The flame of the torch texture (u, v box) drawn as two crossed cards above the head.
const FLAME_U = [0.4, 0.6];
const FLAME_V = [0.61, 0.81];
const TORCH_HALF = 1 / 16;
const TORCH_HEIGHT = 10 / 16;
const TORCH_WALL_BASE = 0.42;
const TORCH_WALL_TOP = 0.2;
const TORCH_WALL_LIFT = 0.2;
// The stick sits below its flame and takes its light at a grazing angle: lit this many levels dimmer.
const TORCH_STICK_DIM = 4;
const UV_WRAP = 64;
const ROT_SEED = 0x5eed;
const FLAG_SWAY = 1;
const FLAG_ROOTED = 2;
const FLAG_WET = 4;

// Faces: +x, -x, +y, -y, +z, -z. U x V = normal, so corners (0,0) (1,0) (1,1) (0,1) wind counter-clockwise.
const NORMALS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const U_AXES = [[0, 1, 0], [0, 0, 1], [0, 0, 1], [1, 0, 0], [1, 0, 0], [0, 1, 0]];
const V_AXES = [[0, 0, 1], [0, 1, 0], [1, 0, 0], [0, 0, 1], [0, 1, 0], [1, 0, 0]];
const CORNERS = [[0, 0], [1, 0], [1, 1], [0, 1]];
const FACE_SLOT = ['side', 'side', 'top', 'bottom', 'side', 'side'];
// Stairs facing (0 -z, 1 +x, 2 +z, 3 -x) to the face index of its full back side.
const FACING_FACE = [5, 0, 4, 1];
// Wall torch and vine state 1..4: the wall is on -x, +x, -z, +z.
const VINE_GAP = 0.03;
const TORCH_WALL = [null, [-1, 0], [1, 0], [0, -1], [0, 1]];

const offset = (v) => v[0] + v[2] * SPAN + v[1] * AREA;
const FACE_STEP = NORMALS.map(offset);
// Per face and corner: the three neighbours in front of the face (side 1, side 2, diagonal) for AO and light.
const SAMPLES = new Int32Array(6 * 4 * 3);
for (let f = 0; f < 6; f++) {
  const u = offset(U_AXES[f]);
  const v = offset(V_AXES[f]);
  for (let k = 0; k < 4; k++) {
    const su = CORNERS[k][0] ? u : -u;
    const sv = CORNERS[k][1] ? v : -v;
    SAMPLES.set([su, sv, su + sv], (f * 4 + k) * 3);
  }
}

const SHAPE = new Uint8Array(ID_MASK + 1);
const RENDER = new Uint8Array(ID_MASK + 1);
const OCCLUDES = new Uint8Array(ID_MASK + 1);
const AO_SOLID = new Uint8Array(ID_MASK + 1);
const LEAVES = new Uint8Array(ID_MASK + 1);
const SWAYS = new Uint8Array(ID_MASK + 1);
const TEX_SCALE = new Uint8Array((ID_MASK + 1) * 6);
const ROTATES = new Uint8Array(ID_MASK + 1);
const LOGS = new Uint8Array(ID_MASK + 1);
// Ground that darkens beside water.
const WETS = new Uint8Array(ID_MASK + 1);
for (const id of [BLOCK.SAND, BLOCK.GRAVEL, BLOCK.DIRT, BLOCK.MUD]) WETS[id] = 1;
const LAYER = new Uint16Array((ID_MASK + 1) * 6);
const NATURAL_IDS = [
  BLOCK.COAL_ORE, BLOCK.IRON_ORE, BLOCK.GOLD_ORE, BLOCK.SKY_GEM_ORE, BLOCK.BEDROCK,
  BLOCK.OAK_LEAVES, BLOCK.PINE_NEEDLES, BLOCK.ICE,
];
for (const b of BLOCKS) {
  SHAPE[b.id] = SHAPES[b.shape];
  RENDER[b.id] = RENDERS[b.render] ?? 0;
  OCCLUDES[b.id] = b.shape === 'cube' && OPACITY[b.id] === MAX_LIGHT ? 1 : 0;
  AO_SOLID[b.id] = b.shape === 'cube' && (b.render === 'opaque' || b.sway) ? 1 : 0;
  LEAVES[b.id] = b.shape === 'cube' && b.sway ? 1 : 0;
  SWAYS[b.id] = b.sway ? 1 : 0;
  for (let f = 0; f < 6; f++) TEX_SCALE[b.id * 6 + f] = FACE_SLOT[f] === 'side' ? (b.sideTexScale ?? b.texScale) : b.texScale;
  ROTATES[b.id] = b.texScale === 1 && NATURAL_IDS.includes(b.id) ? 1 : 0;
  LOGS[b.id] = / Log$/.test(b.name) ? 1 : 0;
}

// Fallback layer order when public/tex/layers.json is missing: sorted unique texture names of the registry.
export function registryLayerNames() {
  const names = new Set();
  for (const b of BLOCKS) {
    if (!b.tex) continue;
    for (const slot of ['top', 'side', 'bottom']) names.add(faceTexture(b, slot));
  }
  return [...names].sort();
}

export function setLayerNames(names) {
  const index = new Map(names.map((n, i) => [n, i]));
  for (const b of BLOCKS) {
    if (!b.tex) continue;
    for (let f = 0; f < 6; f++) LAYER[b.id * 6 + f] = index.get(faceTexture(b, FACE_SLOT[f])) ?? 0;
  }
}
setLayerNames(registryLayerNames());

const vol = new Uint16Array(VOLUME);
const sky = new Uint8Array(VOLUME);
const blockLight = new Uint8Array(VOLUME);
const geos = [new GeometryBuffer(), new GeometryBuffer(), new GeometryBuffer()];

// Scratch for one quad: 4 corners of position, uv, ao, sky, block light and flags.
const P = new Float32Array(12);
const UV = new Float32Array(8);
const AO = new Uint8Array(4);
const SKY = new Uint8Array(4);
const BL = new Uint8Array(4);
const FL = new Uint8Array(4);

// Copies the 9 chunks (dz outer, dx inner) into the padded volume; returns the centre's top non-air y.
function gather(cells9) {
  vol.fill(0);
  vol.fill(BLOCK.BEDROCK, 0, AREA);
  let top = 0;
  for (let k = 0; k < 9; k++) {
    const src = cells9[k];
    if (!src) continue;
    const ox = (k % 3) * CHUNK;
    const oz = Math.floor(k / 3) * CHUNK;
    for (let y = 0; y < HEIGHT; y++) {
      for (let z = 0; z < CHUNK; z++) {
        const s = z * CHUNK + y * CHUNK * CHUNK;
        vol.set(src.subarray(s, s + CHUNK), ox + (oz + z) * SPAN + (y + 1) * AREA);
      }
    }
  }
  const centre = cells9[4];
  for (let i = centre.length - 1; i >= 0; i--) {
    if (centre[i]) {
      top = Math.floor(i / (CHUNK * CHUNK));
      break;
    }
  }
  return top;
}

// Does the neighbour (raw) fully cover the face it shares with us? f is our face toward it.
function covers(raw, f) {
  const id = raw & ID_MASK;
  if (OCCLUDES[id]) return true;
  const shape = SHAPE[id];
  const state = raw >> STATE_SHIFT;
  const theirs = f ^ 1;
  if (shape === SHAPES.slab) return theirs === (state & 1 ? 2 : 3);
  if (shape === SHAPES.stairs) return theirs === (state & 4 ? 2 : 3) || theirs === FACING_FACE[state & 3];
  return false;
}

// Texture coordinates for a vertex at local (px, py, pz) of the block at world (bx, by, bz).
// Natural blocks with texScale > 1 are world-aligned so one texture spans several blocks;
// texScale 1 natural blocks get a random quarter-turn and mirror to hide repetition.
function texCoord(f, id, scale, bx, by, bz, px, py, pz, out, o) {
  let lu;
  let lv;
  let bu;
  let bv = by;
  switch (f) {
    case 0: lu = 1 - pz; lv = py; bu = -bz - 1; break;
    case 1: lu = pz; lv = py; bu = bz; break;
    case 4: lu = px; lv = py; bu = bx; break;
    case 5: lu = 1 - px; lv = py; bu = -bx - 1; break;
    default: lu = px; lv = pz; bu = bx; bv = bz;
  }
  if (scale > 1) {
    const wrap = scale * UV_WRAP;
    out[o] = ((((bu % wrap) + wrap) % wrap) + lu) / scale;
    out[o + 1] = ((((bv % wrap) + wrap) % wrap) + lv) / scale;
    return;
  }
  if (ROTATES[id]) {
    const r = hashInt(ROT_SEED, bx, by, bz);
    if (r & 4) lu = 1 - lu;
    for (let q = r & 3; q > 0; q--) {
      const t = lu;
      lu = lv;
      lv = 1 - t;
    }
  }
  out[o] = lu;
  out[o + 1] = lv;
}

function emit(id, f, nx, ny, nz) {
  const geo = geos[RENDER[id]];
  const flip = AO[0] + AO[2] + SKY[0] + SKY[2] < AO[1] + AO[3] + SKY[1] + SKY[3];
  geo.quad(P, nx, ny, nz, UV, LAYER[id * 6 + f], AO, SKY, BL, FL, flip);
}

function flatLight(i) {
  for (let k = 0; k < 4; k++) {
    SKY[k] = sky[i] * LIGHT_TO_BYTE;
    BL[k] = blockLight[i] * LIGHT_TO_BYTE;
  }
}

// Smooth light and AO for face f of the cell at i: averages the open cells touching each corner.
function smoothLight(i, f, withAo) {
  const q = i + FACE_STEP[f];
  for (let k = 0; k < 4; k++) {
    const s = (f * 4 + k) * 3;
    const a = q + SAMPLES[s];
    const b = q + SAMPLES[s + 1];
    const c = q + SAMPLES[s + 2];
    const sa = AO_SOLID[vol[a] & ID_MASK];
    const sb = AO_SOLID[vol[b] & ID_MASK];
    const sc = AO_SOLID[vol[c] & ID_MASK];
    AO[k] = withAo ? (sa && sb ? 0 : 3 - sa - sb - sc) * AO_TO_BYTE : 3 * AO_TO_BYTE;
    let n = 1;
    let sl = sky[q];
    let bl = blockLight[q];
    if (OPACITY[vol[a] & ID_MASK] < MAX_LIGHT) { sl += sky[a]; bl += blockLight[a]; n++; }
    if (OPACITY[vol[b] & ID_MASK] < MAX_LIGHT) { sl += sky[b]; bl += blockLight[b]; n++; }
    if (!(sa && sb) && OPACITY[vol[c] & ID_MASK] < MAX_LIGHT) { sl += sky[c]; bl += blockLight[c]; n++; }
    SKY[k] = (sl / n) * LIGHT_TO_BYTE;
    BL[k] = (bl / n) * LIGHT_TO_BYTE;
  }
}

// Fills P and UV for an axis-aligned face f of the box (x0..x1, y0..y1, z0..z1) inside block (bx, by, bz).
function boxFace(f, id, lx, ly, lz, bx, bz, box, scale = TEX_SCALE[id * 6 + f]) {
  const n = NORMALS[f];
  const u = U_AXES[f];
  const v = V_AXES[f];
  for (let k = 0; k < 4; k++) {
    const [cu, cv] = CORNERS[k];
    const px = n[0] > 0 ? box[3] : n[0] < 0 ? box[0] : box[(cu * u[0] + cv * v[0]) * 3];
    const py = n[1] > 0 ? box[4] : n[1] < 0 ? box[1] : box[1 + (cu * u[1] + cv * v[1]) * 3];
    const pz = n[2] > 0 ? box[5] : n[2] < 0 ? box[2] : box[2 + (cu * u[2] + cv * v[2]) * 3];
    P[k * 3] = lx + px;
    P[k * 3 + 1] = ly + py;
    P[k * 3 + 2] = lz + pz;
    texCoord(f, id, scale, bx, ly, bz, px, py, pz, UV, k * 2);
  }
}

function cubeFaceVisible(id, i, f) {
  const n = i + FACE_STEP[f];
  const nraw = vol[n];
  const nid = nraw & ID_MASK;
  if (covers(nraw, f)) return false;
  if (LEAVES[id] && LEAVES[nid]) {
    // Leaf faces inside a canopy stay one layer deep so holes still show leaves behind them.
    const beyond = vol[n + FACE_STEP[f]] & ID_MASK;
    return !(LEAVES[beyond] || OCCLUDES[beyond]);
  }
  return RENDER[id] === RENDERS.opaque || nid !== id;
}

const UNIT = [0, 0, 0, 1, 1, 1];

// A log lying along x (axis 1) or z (axis 2) shows end grain on the faces of that axis, and its bark
// grain (texture v) is turned to run along the log. Returns the face whose texture slot to use.
function orientLog(f, axis) {
  const along = axis === 1 ? 0 : 2;
  if (NORMALS[f][along] !== 0) return 2;
  if (V_AXES[f][along] === 0) {
    for (let k = 0; k < 4; k++) {
      const u = UV[k * 2];
      UV[k * 2] = UV[k * 2 + 1];
      UV[k * 2 + 1] = u;
    }
  }
  return 0;
}

// A grass side that drops only one block (the block diagonally below is solid) shows turf, so
// one-block steps read as a grassy slope instead of brown contour stripes.
function grassRiser(id, i, f) {
  return id === BLOCK.GRASS && FACE_SLOT[f] === 'side' && OCCLUDES[vol[i + FACE_STEP[f] - AREA] & ID_MASK] === 1;
}

const SIDE_FACES = [0, 1, 4, 5];
function nearWater(i) {
  if ((vol[i + AREA] & ID_MASK) === BLOCK.WATER) return true;
  for (const f of SIDE_FACES) {
    const n = i + FACE_STEP[f];
    if ((vol[n] & ID_MASK) === BLOCK.WATER || (vol[n - AREA] & ID_MASK) === BLOCK.WATER) return true;
  }
  return false;
}

// Pushes the current quad out along face f's normal and enlarges it (and its UVs) about its centre;
// leaves its tilted shading normal in LEAF_N.
function puffLeaf(f, bx, by, bz) {
  const r = hashInt(ROT_SEED + f, bx, by, bz);
  const out = LEAF_PUFF[0] + ((r & 255) / 255) * (LEAF_PUFF[1] - LEAF_PUFF[0]);
  const n = NORMALS[f];
  for (let c = 0; c < 3; c++) LEAF_N[c] = n[c] + ((((r >>> (8 + c * 8)) & 255) / 255) - 0.5) * 2 * LEAF_TILT;
  LEAF_N[1] += LEAF_LIFT;
  const len = Math.hypot(LEAF_N[0], LEAF_N[1], LEAF_N[2]);
  for (let c = 0; c < 3; c++) LEAF_N[c] /= len;
  for (let c = 0; c < 3; c++) {
    const mid = (P[c] + P[3 + c] + P[6 + c] + P[9 + c]) / 4;
    for (let k = 0; k < 4; k++) P[k * 3 + c] = mid + (P[k * 3 + c] - mid) * LEAF_SPREAD + n[c] * out;
  }
  for (let c = 0; c < 2; c++) {
    const mid = (UV[c] + UV[2 + c] + UV[4 + c] + UV[6 + c]) / 4;
    for (let k = 0; k < 4; k++) UV[k * 2 + c] = mid + (UV[k * 2 + c] - mid) * LEAF_SPREAD;
  }
}

function cube(id, i, lx, ly, lz, bx, bz) {
  FL.fill((SWAYS[id] ? FLAG_SWAY : 0) | (WETS[id] && nearWater(i) ? FLAG_WET : 0));
  const state = LOGS[id] ? vol[i] >> STATE_SHIFT : 0;
  const axis = state & LOG_AXIS_MASK;
  for (let f = 0; f < 6; f++) {
    if (!cubeFaceVisible(id, i, f)) continue;
    smoothLight(i, f, true);
    const riser = grassRiser(id, i, f);
    boxFace(f, id, lx, ly, lz, bx, bz, UNIT, riser ? TEX_SCALE[id * 6 + 2] : TEX_SCALE[id * 6 + f]);
    let slot = axis ? orientLog(f, axis) : f;
    if (riser) slot = 2;
    if (state & LOG_BARK) slot = 0;
    let n = NORMALS[f];
    if (LEAVES[id]) {
      puffLeaf(f, bx, ly, bz);
      n = LEAF_N;
    }
    emit(id, slot, n[0], n[1], n[2]);
  }
}

function boxes(id, raw, i, lx, ly, lz, bx, bz) {
  const state = raw >> STATE_SHIFT;
  FL.fill(0);
  const list = [];
  if (SHAPE[id] === SHAPES.slab) {
    list.push(state & 1 ? [0, 0.5, 0, 1, 1, 1] : [0, 0, 0, 1, 0.5, 1]);
  } else {
    const upside = (state & 4) !== 0;
    const [y0, y1] = upside ? [0.5, 1] : [0, 0.5];
    const [s0, s1] = upside ? [0, 0.5] : [0.5, 1];
    list.push([0, y0, 0, 1, y1, 1]);
    const facing = state & 3;
    const half = [[0, s0, 0, 1, s1, 0.5], [0.5, s0, 0, 1, s1, 1], [0, s0, 0.5, 1, s1, 1], [0, s0, 0, 0.5, s1, 1]];
    list.push(half[facing]);
  }
  for (const box of list) {
    for (let f = 0; f < 6; f++) {
      const n = NORMALS[f];
      const onEdge = (n[0] > 0 && box[3] === 1) || (n[0] < 0 && box[0] === 0) || (n[1] > 0 && box[4] === 1)
        || (n[1] < 0 && box[1] === 0) || (n[2] > 0 && box[5] === 1) || (n[2] < 0 && box[2] === 0);
      if (onEdge && covers(vol[i + FACE_STEP[f]], f)) continue;
      AO.fill(3 * AO_TO_BYTE);
      flatLight(onEdge ? i + FACE_STEP[f] : i);
      boxFace(f, id, lx, ly, lz, bx, bz, box);
      emit(id, f, n[0], n[1], n[2]);
    }
  }
}

function liquidDepth(id, i) {
  let n = 0;
  while (n < LIQUID_DEPTH_CELLS && (vol[i - n * AREA] & ID_MASK) === id) n++;
  return n;
}

// Depth for each surface corner, averaged over the columns touching it, so shores shade smoothly.
function surfaceDepth(id, i) {
  const own = liquidDepth(id, i);
  for (let k = 0; k < 4; k++) {
    const s = (2 * 4 + k) * 3;
    const sum = own + liquidDepth(id, i + SAMPLES[s]) + liquidDepth(id, i + SAMPLES[s + 1]) + liquidDepth(id, i + SAMPLES[s + 2]);
    AO[k] = Math.round((sum / 4 / LIQUID_DEPTH_CELLS) * 255);
  }
}

function liquid(id, i, lx, ly, lz, bx, bz) {
  const above = vol[i + AREA] & ID_MASK;
  const capped = above === id || SHAPE[above] === SHAPES.cube;
  const top = capped ? 1 : LIQUID_TOP;
  const box = [0, 0, 0, 1, top, 1];
  FL.fill(0);
  for (let f = 0; f < 6; f++) {
    const nid = vol[i + FACE_STEP[f]] & ID_MASK;
    if (nid === id || OCCLUDES[nid] || (f === 2 && capped)) continue;
    smoothLight(i, f, false);
    if (f === 2) surfaceDepth(id, i);
    boxFace(f, id, lx, ly, lz, bx, bz, box);
    const n = NORMALS[f];
    emit(id, f, n[0], n[1], n[2]);
  }
}

// Two square crossed cards a quarter-turn apart, each plant at its own size, spot and heading.
// Cards keep their true normals: the double-sided material flips them for the back.
function crossCards(id, cx, y, cz, size, yaw) {
  const half = size / 2;
  for (const a of [yaw, yaw + Math.PI / 2]) {
    const ux = Math.cos(a) * half;
    const uz = Math.sin(a) * half;
    P.set([cx - ux, y, cz - uz, cx + ux, y, cz + uz, cx + ux, y + size, cz + uz, cx - ux, y + size, cz - uz]);
    emit(id, 0, -Math.sin(a), 0, Math.cos(a));
  }
}

function cross(id, i, lx, ly, lz, bx, by, bz) {
  const r = hashInt(ROT_SEED, bx, by, bz);
  const jx = ((r & 255) / 255 - 0.5) * 2 * PLANT_JITTER;
  const jz = (((r >> 8) & 255) / 255 - 0.5) * 2 * PLANT_JITTER;
  const size = (PLANT_SIZE[id] ?? 1) * (1 + ((((r >> 16) & 255) / 255) - 0.5) * PLANT_SIZE_JITTER);
  flatLight(i);
  for (let k = 0; k < 4; k++) {
    AO[k] = (k < 2 ? PLANT_BASE_AO : 3) * AO_TO_BYTE;
    FL[k] = k < 2 ? FLAG_SWAY | FLAG_ROOTED : FLAG_SWAY;
  }
  UV.set([0, 0, 1, 0, 1, 1, 0, 1]);
  crossCards(id, lx + 0.5 + jx, ly, lz + 0.5 + jz, size, ((r >>> 24) / 255) * Math.PI);
}

function torch(id, raw, i, lx, ly, lz) {
  const wall = TORCH_WALL[raw >> STATE_SHIFT];
  const [bx, bz, tx, tz] = wall
    ? [0.5 + wall[0] * TORCH_WALL_BASE, 0.5 + wall[1] * TORCH_WALL_BASE, 0.5 + wall[0] * TORCH_WALL_TOP, 0.5 + wall[1] * TORCH_WALL_TOP]
    : [0.5, 0.5, 0.5, 0.5];
  const y0 = wall ? TORCH_WALL_LIFT : 0;
  const y1 = y0 + TORCH_HEIGHT;
  const s = TORCH_HALF;
  AO.fill(3 * AO_TO_BYTE);
  FL.fill(0);
  flatLight(i);
  BL.fill(Math.max(0, blockLight[i] - TORCH_STICK_DIM) * LIGHT_TO_BYTE);
  const u0 = 0.5 - s;
  const u1 = 0.5 + s;
  // Four sides around the leaning stick (corner a to corner c runs counter-clockwise), then its cap.
  const sides = [[s, s, s, -s, 1, 0], [-s, -s, -s, s, -1, 0], [-s, s, s, s, 0, 1], [s, -s, -s, -s, 0, -1]];
  for (const [ax, az, cx, cz, nx, nz] of sides) {
    P.set([lx + bx + ax, ly + y0, lz + bz + az, lx + bx + cx, ly + y0, lz + bz + cz,
      lx + tx + cx, ly + y1, lz + tz + cz, lx + tx + ax, ly + y1, lz + tz + az]);
    UV.set([u0, 0, u1, 0, u1, TORCH_HEIGHT, u0, TORCH_HEIGHT]);
    emit(id, 0, nx, 0, nz);
  }
  P.set([lx + tx - s, ly + y1, lz + tz - s, lx + tx - s, ly + y1, lz + tz + s,
    lx + tx + s, ly + y1, lz + tz + s, lx + tx + s, ly + y1, lz + tz - s]);
  UV.set([u0, TORCH_HEIGHT - 2 * s, u0, TORCH_HEIGHT, u1, TORCH_HEIGHT, u1, TORCH_HEIGHT - 2 * s]);
  emit(id, 2, 0, 1, 0);
  // The flame: texture v maps straight to height above the torch base, as on the stick.
  for (let k = 0; k < 4; k++) FL[k] = k < 2 ? FLAG_SWAY | FLAG_ROOTED : FLAG_SWAY;
  UV.set([FLAME_U[0], FLAME_V[0], FLAME_U[1], FLAME_V[0], FLAME_U[1], FLAME_V[1], FLAME_U[0], FLAME_V[1]]);
  crossCards(id, lx + tx, ly + y0 + FLAME_V[0], lz + tz, FLAME_U[1] - FLAME_U[0], 0);
}

// One sheet just off the wall the vine hangs on (state 1..4); light comes from the open cell it fills.
function vine(id, raw, i, lx, ly, lz, bx, bz) {
  const wall = TORCH_WALL[raw >> STATE_SHIFT] ?? TORCH_WALL[1];
  const f = wall[0] < 0 ? 1 : wall[0] > 0 ? 0 : wall[1] < 0 ? 5 : 4;
  const d = 1 - VINE_GAP;
  const box = [
    wall[0] > 0 ? d : 0, 0, wall[1] > 0 ? d : 0,
    wall[0] < 0 ? 1 - d : 1, 1, wall[1] < 0 ? 1 - d : 1,
  ];
  // The sheet faces away from the wall, so it is the box face opposite the wall side.
  const face = f ^ 1;
  flatLight(i);
  AO.fill(3 * AO_TO_BYTE);
  FL.fill(FLAG_SWAY);
  boxFace(face, id, lx, ly, lz, bx, bz, box);
  const n = NORMALS[face];
  emit(id, 0, n[0], n[1], n[2]);
}

// Meshes the centre chunk of a 3x3 neighbourhood (cells9: dz -1..1 outer, dx -1..1 inner, missing = null).
export function meshChunk(cx, cz, cells9) {
  const top = gather(cells9);
  computeLight(vol, sky, blockLight);
  for (const g of geos) g.reset();
  for (let ly = 0; ly <= top; ly++) {
    for (let lz = 0; lz < CHUNK; lz++) {
      for (let lx = 0; lx < CHUNK; lx++) {
        const i = lx + CHUNK + (lz + CHUNK) * SPAN + (ly + 1) * AREA;
        const raw = vol[i];
        const id = raw & ID_MASK;
        if (!id) continue;
        const bx = cx * CHUNK + lx;
        const bz = cz * CHUNK + lz;
        switch (SHAPE[id]) {
          case SHAPES.cube: cube(id, i, lx, ly, lz, bx, bz); break;
          case SHAPES.liquid: liquid(id, i, lx, ly, lz, bx, bz); break;
          case SHAPES.cross: cross(id, i, lx, ly, lz, bx, ly, bz); break;
          case SHAPES.torch: torch(id, raw, i, lx, ly, lz); break;
          case SHAPES.vine: vine(id, raw, i, lx, ly, lz, bx, bz); break;
          case SHAPES.slab:
          case SHAPES.stairs: boxes(id, raw, i, lx, ly, lz, bx, bz); break;
          default: break;
        }
      }
    }
  }
  return { opaque: geos[0].result(), cutout: geos[1].result(), water: geos[2].result() };
}
