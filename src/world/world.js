// Main-thread chunk store: streams chunks around the player through a worker pool, keeps edits,
// builds chunk meshes and answers block queries (get/set, raycast, surface, sky exposure, structures).
import * as THREE from 'three';
import { BLOCKS } from '../blocks/registry.js';
import { CHUNK, HEIGHT, SEA_LEVEL, ID_MASK, index, pack, chunkKey, toChunk, toLocal } from './constants.js';
import { getTerrain, BIOME } from './generator.js';
import { findStructures } from './structures.js';
import { seedFrom } from '../core/rng.js';

const MAX_WORKERS = 4;
const JOBS_PER_WORKER = 2;
const UNLOAD_MARGIN = 2;
// Blocks of light spread across a chunk border when an edit changes light.
const LIGHT_REACH = 14;
const BOUNDS_PAD = 0.5;
const BUCKETS = ['opaque', 'cutout', 'water'];
// Water takes sun shadows (glint and shading) but never casts them.
const CASTS_SHADOW = { opaque: true, cutout: true, water: false };
const KEY_OFFSET = 0x8000;
const SPAWN_SEARCH = 2000;
const SPAWN_STEP = 16;
const SPAWN_BIOMES = new Set([BIOME.PLAINS, BIOME.BEACH]);

const SOLID = new Uint8Array(ID_MASK + 1);
const LIQUID = new Uint8Array(ID_MASK + 1);
const GROUND = new Uint8Array(ID_MASK + 1);
for (const b of BLOCKS) {
  SOLID[b.id] = b.solid ? 1 : 0;
  LIQUID[b.id] = b.shape === 'liquid' ? 1 : 0;
  GROUND[b.id] = b.id && b.shape !== 'cross' && b.shape !== 'torch' && b.shape !== 'vine' ? 1 : 0;
}

const numKey = (cx, cz) => (cx + KEY_OFFSET) * 0x10000 + (cz + KEY_OFFSET);

class WorkerPool {
  constructor(onResult) {
    const cores = navigator.hardwareConcurrency || 2;
    const count = Math.max(1, Math.min(MAX_WORKERS, cores - 1));
    this.slots = [];
    for (let i = 0; i < count; i++) {
      const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      const slot = { worker, busy: 0 };
      worker.onmessage = (e) => {
        slot.busy--;
        onResult(e.data);
      };
      worker.onerror = (e) => console.error('world worker error', e.message);
      this.slots.push(slot);
    }
  }

  free() {
    let best = null;
    for (const s of this.slots) {
      if (s.busy < JOBS_PER_WORKER && (!best || s.busy < best.busy)) best = s;
    }
    return best;
  }

  post(msg, transfer) {
    const slot = this.free();
    slot.busy++;
    slot.worker.postMessage(msg, transfer ?? []);
  }
}

function readSeed(game) {
  if (game.seed !== undefined) return seedFrom(game.seed);
  const param = new URLSearchParams(location.search).get('seed');
  return seedFrom(param ?? Math.floor(Math.random() * 2 ** 31));
}

function makeGeometry(data) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(data.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(data.normal, 3, true));
  g.setAttribute('uv', new THREE.BufferAttribute(data.uv, 2));
  g.setAttribute('aLayer', new THREE.BufferAttribute(data.layer, 1));
  g.setAttribute('aShade', new THREE.BufferAttribute(data.shade, 4, true));
  g.setIndex(new THREE.BufferAttribute(data.index, 1));
  const [minY, maxY] = data.bounds;
  g.boundingBox = new THREE.Box3(
    new THREE.Vector3(-BOUNDS_PAD, minY - BOUNDS_PAD, -BOUNDS_PAD),
    new THREE.Vector3(CHUNK + BOUNDS_PAD, maxY + BOUNDS_PAD, CHUNK + BOUNDS_PAD),
  );
  g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
  return g;
}

export class World {
  constructor(game) {
    this.game = game;
    this.seed = readSeed(game);
    this.terrain = getTerrain(this.seed);
    // Player edits per chunk: chunkKey -> Map(cell index -> raw). Replayed onto every regenerated chunk.
    this.edits = new Map();
    this.chunks = new Map();
    this.group = new THREE.Group();
    this.group.name = 'chunks';
    this.pool = new WorkerPool((msg) => this.onResult(msg));
    this.nextJob = 1;
    this.plan = [];
    this.planFor = null;
    this.remesh = [];
    this.remeshPending = new Set();
    this.cache = null;
    game.events.on('settings:changed', ({ key }) => {
      if (key === 'viewDistance') this.planFor = null;
    });
  }

  chunk(cx, cz) {
    return this.chunks.get(numKey(cx, cz));
  }

  chunkAt(x, z) {
    const cx = x >> 4;
    const cz = z >> 4;
    const c = this.cache;
    if (c && c.cx === cx && c.cz === cz) return c;
    const found = this.chunks.get(numKey(cx, cz));
    if (found) this.cache = found;
    return found;
  }

  getRaw(x, y, z) {
    const bx = Math.floor(x);
    const by = Math.floor(y);
    const bz = Math.floor(z);
    if (by < 0 || by >= HEIGHT) return 0;
    const c = this.chunkAt(bx, bz);
    if (!c || !c.cells) return 0;
    return c.cells[(bx & 15) + (bz & 15) * CHUNK + by * CHUNK * CHUNK];
  }

  getId(x, y, z) {
    return this.getRaw(x, y, z) & ID_MASK;
  }

  // Unloaded ground counts as solid so nothing falls out of the world while it streams in.
  isSolid(x, y, z) {
    if (y < 0) return true;
    if (y >= HEIGHT) return false;
    if (!this.isLoaded(x, z)) return true;
    return SOLID[this.getRaw(x, y, z) & ID_MASK] === 1;
  }

  isLoaded(x, z) {
    return !!this.chunkAt(Math.floor(x), Math.floor(z))?.cells;
  }

  // Highest block that is not air, a plant or a torch; falls back to the generator's terrain height when unloaded.
  surfaceY(x, z) {
    const bx = Math.floor(x);
    const bz = Math.floor(z);
    if (!this.isLoaded(bx, bz)) return this.terrain.height(bx, bz);
    for (let y = HEIGHT - 1; y > 0; y--) {
      if (GROUND[this.getId(bx, y, bz)]) return y;
    }
    return 0;
  }

  skyExposed(x, y, z) {
    const bx = Math.floor(x);
    const bz = Math.floor(z);
    for (let yy = Math.floor(y) + 1; yy < HEIGHT; yy++) {
      if (SOLID[this.getId(bx, yy, bz)]) return false;
    }
    return true;
  }

  // Open dry ground nearest the origin for a new player: a pure function of the seed, usable before loading.
  spawnPoint() {
    for (let r = 0; r < SPAWN_SEARCH; r += SPAWN_STEP) {
      const steps = Math.max(1, Math.round((2 * Math.PI * r) / SPAWN_STEP));
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const x = Math.round(Math.cos(a) * r);
        const z = Math.round(Math.sin(a) * r);
        const col = this.terrain.column(x, z);
        if (col.height > SEA_LEVEL + 1 && SPAWN_BIOMES.has(col.biome)) return new THREE.Vector3(x + 0.5, col.height + 1, z + 0.5);
      }
    }
    return new THREE.Vector3(0.5, this.terrain.height(0, 0) + 1, 0.5);
  }

  findStructures(kind, x, z, radius) {
    return findStructures(this.terrain, kind, x, z, radius);
  }

  setBlock(x, y, z, id, state = 0) {
    if (y < 0 || y >= HEIGHT) return false;
    const c = this.chunkAt(x, z);
    if (!c || !c.cells) return false;
    const lx = toLocal(x);
    const lz = toLocal(z);
    const i = index(lx, y, lz);
    const before = BLOCKS[c.cells[i] & ID_MASK];
    const after = BLOCKS[id];
    const raw = pack(id, state);
    c.cells[i] = raw;
    const key = chunkKey(c.cx, c.cz);
    if (!this.edits.has(key)) this.edits.set(key, new Map());
    this.edits.get(key).set(i, raw);
    this.queueRemesh(c, true);
    // Neighbours sharing the edge always remesh (faces, AO); light changes reach further in.
    const lit = before.light !== after.light || before.render !== after.render || before.shape !== after.shape;
    const reach = lit ? LIGHT_REACH : 1;
    const touches = (l, d) => (d === 0 ? true : d < 0 ? l < reach : l > CHUNK - 1 - reach);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        if ((dx || dz) && touches(lx, dx) && touches(lz, dz)) {
          const n = this.chunk(c.cx + dx, c.cz + dz);
          if (n) this.queueRemesh(n, false);
        }
      }
    }
    return true;
  }

  // DDA through the grid; returns the first non-air, non-liquid block hit and the face it was entered by.
  // `solidOnly` passes through plants, torches and ivy too, as arrows, fire and blows do.
  raycast(origin, dir, maxDist, solidOnly = false) {
    const len = Math.hypot(dir.x, dir.y, dir.z);
    const dx = dir.x / len;
    const dy = dir.y / len;
    const dz = dir.z / len;
    let x = Math.floor(origin.x);
    let y = Math.floor(origin.y);
    let z = Math.floor(origin.z);
    const sx = Math.sign(dx);
    const sy = Math.sign(dy);
    const sz = Math.sign(dz);
    const tdx = sx ? Math.abs(1 / dx) : Infinity;
    const tdy = sy ? Math.abs(1 / dy) : Infinity;
    const tdz = sz ? Math.abs(1 / dz) : Infinity;
    let tx = sx > 0 ? (x + 1 - origin.x) * tdx : sx < 0 ? (origin.x - x) * tdx : Infinity;
    let ty = sy > 0 ? (y + 1 - origin.y) * tdy : sy < 0 ? (origin.y - y) * tdy : Infinity;
    let tz = sz > 0 ? (z + 1 - origin.z) * tdz : sz < 0 ? (origin.z - z) * tdz : Infinity;
    let nx = 0;
    let ny = 0;
    let nz = 0;
    let t = 0;
    while (t <= maxDist) {
      const raw = this.getRaw(x, y, z);
      const id = raw & ID_MASK;
      if (id && !LIQUID[id] && (!solidOnly || SOLID[id])) {
        const point = new THREE.Vector3(origin.x + dx * t, origin.y + dy * t, origin.z + dz * t);
        return { x, y, z, nx, ny, nz, id, raw, dist: t, point };
      }
      if (tx < ty && tx < tz) {
        t = tx;
        tx += tdx;
        x += sx;
        nx = -sx; ny = 0; nz = 0;
      } else if (ty < tz) {
        t = ty;
        ty += tdy;
        y += sy;
        nx = 0; ny = -sy; nz = 0;
      } else {
        t = tz;
        tz += tdz;
        z += sz;
        nx = 0; ny = 0; nz = -sz;
      }
    }
    return null;
  }

  ready() {
    if (!this.planFor) return false;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!this.chunk(this.planFor.cx + dx, this.planFor.cz + dz)?.meshed) return false;
      }
    }
    return true;
  }

  update(playerPos) {
    if (!this.group.parent) (this.game.scene ?? this.game.render.scene).add(this.group);
    const cx = toChunk(playerPos.x);
    const cz = toChunk(playerPos.z);
    const vd = this.game.settings.get('viewDistance');
    const p = this.planFor;
    if (!p || p.cx !== cx || p.cz !== cz || p.vd !== vd) this.replan(cx, cz, vd);
    this.dispatch();
  }

  // Nearest-first list of chunks to have: generated out to vd + 1 (mesh neighbours), meshed out to vd.
  replan(cx, cz, vd) {
    this.planFor = { cx, cz, vd };
    const genR = vd + 1;
    const plan = [];
    for (let dz = -genR; dz <= genR; dz++) {
      for (let dx = -genR; dx <= genR; dx++) {
        const d2 = dx * dx + dz * dz;
        if (d2 <= (genR + 0.5) ** 2) plan.push({ cx: cx + dx, cz: cz + dz, mesh: d2 <= (vd + 0.5) ** 2, d2 });
      }
    }
    plan.sort((a, b) => a.d2 - b.d2);
    this.plan = plan;
    const dropR2 = (vd + UNLOAD_MARGIN + 0.5) ** 2;
    for (const c of [...this.chunks.values()]) {
      if ((c.cx - cx) ** 2 + (c.cz - cz) ** 2 > dropR2) this.unload(c);
    }
  }

  dispatch() {
    while (this.remesh.length && this.pool.free()) {
      const c = this.remesh.shift();
      if (!this.remeshPending.delete(c)) continue;
      if (this.chunks.get(numKey(c.cx, c.cz)) === c && this.neighboursReady(c)) this.requestMesh(c);
    }
    for (const entry of this.plan) {
      if (!this.pool.free()) return;
      const key = numKey(entry.cx, entry.cz);
      const c = this.chunks.get(key);
      if (!c) {
        const fresh = { cx: entry.cx, cz: entry.cz, cells: null, meshes: {}, meshed: false, meshing: false, shownJob: 0 };
        this.chunks.set(key, fresh);
        this.pool.post({ type: 'generate', id: this.nextJob++, seed: this.seed, cx: entry.cx, cz: entry.cz });
      } else if (entry.mesh && c.cells && !c.meshed && !c.meshing && this.neighboursReady(c)) {
        this.requestMesh(c);
      }
    }
  }

  neighboursReady(c) {
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!this.chunk(c.cx + dx, c.cz + dz)?.cells) return false;
      }
    }
    return true;
  }

  queueRemesh(c, urgent) {
    if (!c.meshed && !c.meshing) return;
    this.remeshPending.add(c);
    if (urgent) this.remesh.unshift(c);
    else this.remesh.push(c);
  }

  requestMesh(c) {
    const cells = [];
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) cells.push(this.chunk(c.cx + dx, c.cz + dz).cells);
    }
    c.meshing = true;
    c.pendingJob = this.nextJob++;
    this.pool.post({ type: 'mesh', id: c.pendingJob, cx: c.cx, cz: c.cz, cells });
  }

  onResult(msg) {
    const c = this.chunk(msg.cx, msg.cz);
    if (!c) return;
    if (msg.type === 'generated') {
      c.cells = msg.cells;
      const edits = this.edits.get(chunkKey(c.cx, c.cz));
      if (edits) for (const [i, raw] of edits) c.cells[i] = raw;
      return;
    }
    // A newer mesh of this chunk may already be shown; never go back to older geometry.
    if (msg.id < c.shownJob) return;
    c.shownJob = msg.id;
    if (msg.id >= c.pendingJob) c.meshing = false;
    c.meshed = true;
    for (const name of BUCKETS) this.setMesh(c, name, msg[name]);
  }

  setMesh(c, name, data) {
    const old = c.meshes[name];
    if (!data) {
      if (old) {
        this.group.remove(old);
        old.geometry.dispose();
        delete c.meshes[name];
      }
      return;
    }
    const geometry = makeGeometry(data);
    if (old) {
      old.geometry.dispose();
      old.geometry = geometry;
      return;
    }
    const material = this.game.render.chunkMaterials[name];
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(c.cx * CHUNK, 0, c.cz * CHUNK);
    mesh.castShadow = CASTS_SHADOW[name];
    mesh.receiveShadow = true;
    if (material.userData.customDepthMaterial) mesh.customDepthMaterial = material.userData.customDepthMaterial;
    if (material.userData.customDistanceMaterial) mesh.customDistanceMaterial = material.userData.customDistanceMaterial;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    c.meshes[name] = mesh;
    this.group.add(mesh);
  }

  unload(c) {
    for (const name of BUCKETS) this.setMesh(c, name, null);
    this.chunks.delete(numKey(c.cx, c.cz));
    this.remeshPending.delete(c);
    if (this.cache === c) this.cache = null;
  }
}
