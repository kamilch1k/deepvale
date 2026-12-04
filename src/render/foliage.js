import * as THREE from 'three';
import { BLOCK, BLOCKS } from '../blocks/registry.js';
import { patchWorldShader, glf } from './worldShader.js';

// Instanced grass tufts on open grass blocks around the player. The ground is scanned in square
// patches; density thinning and the distance fade happen in the shader so nothing pops on the CPU.

const RADIUS = 28;
const PATCH = 8;
const TUFTS_PER_BLOCK = 4;
const MAX_TUFTS = 16384;
const SCANS_PER_FRAME = 2;
const RETRY_SECONDS = 1;
const CANOPY_SCAN = 14;
const UNDER_CANOPY_SKY = 0.9;
const CANOPY = new Set([BLOCK.OAK_LEAVES, BLOCK.PINE_NEEDLES, BLOCK.OAK_LOG, BLOCK.PINE_LOG]);

// A tuft is real geometry: tapered blades that curve outward from a small root circle.
const BLADES = 8;
const SEGMENTS = 3;
const BLADE_WIDTH = [0.025, 0.045];
const BLADE_LENGTH = [0.26, 0.55];
const BLADE_LEAN = [0.15, 0.5];
const ROOT_SPREAD = 0.1;
const BLADE_SHADE = [0.72, 1];
const NORMAL_UP = 0.5;
const BLADE_SEED = 1337;
const BLOCK_JITTER = 0.4;
const SCALE_MIN = 0.65;
const SCALE_MAX = 1.25;

const DENSE_RADIUS = 9;
const FAR_DENSITY = 0.35;
const FADE_BAND = 6;
const FADE_MIN_SCALE = 0.35;
const GRASS_SWAY = 1.6;
const TRAMPLE_RADIUS = 0.9;
const TRAMPLE_HEIGHT = 1.5;
const TRAMPLE_PUSH = 0.35;
const TRAMPLE_SINK = 0.15;
const ROOT_SHADE = 0.75;
const TIP_SHADE = 1.05;
const ROOT_AO = 0.6;
const HUE_VARIATION = 0.18;
const GRASS_COLOR_LOD = 4;
const GRASS_ROUGHNESS = 0.85;
const GRASS_TEX_SCALE = BLOCKS[BLOCK.GRASS].texScale;

function hash(x, z, i) {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(z, 0x165667b1) ^ Math.imul(i + 1, 0x9e3779b9);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// uv.x carries a per-blade shade, uv.y the height along the blade (0 root, 1 tip). Normals lean up so
// tufts light like the ground they stand on; both faces keep the same normal.
function buildTuftGeometry() {
  const position = [];
  const normal = [];
  const uv = [];
  const index = [];
  const up = new THREE.Vector3(0, 1, 0);
  const pick = ([lo, hi], t) => lo + (hi - lo) * t;
  for (let b = 0; b < BLADES; b++) {
    const r = (k) => hash(b, BLADE_SEED, k);
    const yaw = (b / BLADES + r(0) * 0.5) * Math.PI * 2;
    const out = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw));
    const side = new THREE.Vector3(-out.z, 0, out.x);
    const n = out.clone().lerp(up, NORMAL_UP).normalize();
    const rootR = ROOT_SPREAD * Math.sqrt(r(1));
    const root = out.clone().multiplyScalar(rootR);
    const length = pick(BLADE_LENGTH, r(2));
    const width = pick(BLADE_WIDTH, r(3));
    const lean = pick(BLADE_LEAN, r(4)) * length;
    const shade = pick(BLADE_SHADE, r(5));
    const base = position.length / 3;
    for (let s = 0; s <= SEGMENTS; s++) {
      const t = s / SEGMENTS;
      const half = (width * (1 - t)) / 2;
      const c = root.clone().addScaledVector(out, lean * t * t);
      c.y = length * t * (1 - 0.25 * t * t);
      for (const sign of [-1, 1]) {
        position.push(c.x + side.x * half * sign, c.y, c.z + side.z * half * sign);
        normal.push(n.x, n.y, n.z);
        uv.push(shade, t);
      }
    }
    for (let s = 0; s < SEGMENTS; s++) {
      const a = base + s * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  for (const name of ['aOffset', 'aTuft']) {
    const attr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_TUFTS * 4), 4);
    attr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, attr);
  }
  geometry.instanceCount = 0;
  return geometry;
}

const VERTEX_PARS = /* glsl */ `
attribute vec4 aOffset;
attribute vec4 aTuft;
uniform vec3 uTrampleAt;
varying vec2 vTexUv;
varying vec4 vTuft;
varying float vFade;
`;

// aOffset: root xyz + yaw. aTuft: x rank (thinned out with distance), y scale, z hue, w sky light.
const PLACE = /* glsl */ `
float dvTuftDist = distance(aOffset.xyz, uCameraPos);
float dvKeep = step(aTuft.x, mix(1.0, ${glf(FAR_DENSITY)}, smoothstep(${glf(DENSE_RADIUS)}, ${glf(RADIUS)}, dvTuftDist)));
vFade = 1.0 - smoothstep(${glf(RADIUS - FADE_BAND)}, ${glf(RADIUS)}, dvTuftDist);
float dvCos = cos(aOffset.w);
float dvSin = sin(aOffset.w);
vec3 dvP = transformed * aTuft.y * dvKeep * mix(${glf(FADE_MIN_SCALE)}, 1.0, vFade);
transformed = aOffset.xyz + vec3(dvCos * dvP.x + dvSin * dvP.z, dvP.y, -dvSin * dvP.x + dvCos * dvP.z);
`;

const DISPLACE = /* glsl */ `
dvOffset = dvWindOffset(dvWorld) * (uv.y * uv.y * ${glf(GRASS_SWAY)});
vec2 dvAway = dvWorld.xz - uTrampleAt.xz;
float dvAwayLen = length(dvAway);
float dvTrample = (1.0 - smoothstep(0.0, ${glf(TRAMPLE_RADIUS)}, dvAwayLen)) * step(abs(dvWorld.y - uTrampleAt.y), ${glf(TRAMPLE_HEIGHT)});
dvOffset.xz += dvAway / max(dvAwayLen, 1e-3) * dvTrample * ${glf(TRAMPLE_PUSH)} * uv.y;
dvOffset.y -= dvTrample * ${glf(TRAMPLE_SINK)} * uv.y;
`;

const VARYINGS = /* glsl */ `
vTexUv = uv;
vTuft = aTuft;
vWorldNormal = vec3(dvCos * normal.x + dvSin * normal.z, normal.y, -dvSin * normal.x + dvCos * normal.z);
`;

const FRAGMENT_PARS = /* glsl */ `
uniform sampler2DArray tAlbedo;
uniform float uGrassLayer;
varying vec2 vTexUv;
varying vec4 vTuft;
varying float vFade;
float dvDither(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}
`;

// Colour comes from a blurred mip of the grass top texture under the tuft, so tufts match the ground.
const SURFACE = /* glsl */ `
if (dvDither(gl_FragCoord.xy) > vFade) discard;
vec3 dvGround = textureLod(tAlbedo, vec3(vWorldPos.xz / ${glf(GRASS_TEX_SCALE)}, uGrassLayer), ${glf(GRASS_COLOR_LOD)}).rgb;
float dvHue = (vTuft.z * 2.0 - 1.0) * ${glf(HUE_VARIATION)};
vec3 dvTint = vec3(1.0 + dvHue, 1.0 + dvHue * 0.4, 1.0 - dvHue * 0.6);
diffuseColor.rgb *= dvGround * dvTint * vTexUv.x * mix(${glf(ROOT_SHADE)}, ${glf(TIP_SHADE)}, vTexUv.y);
vec3 dvNw = normalize(vWorldNormal);
float dvSky = vTuft.w;
float dvBlockLight = 0.0;
float dvAo = mix(${glf(ROOT_AO)}, 1.0, vTexUv.y);
float dvRoughness = ${glf(GRASS_ROUGHNESS)};
float dvMetalness = 0.0;
vec3 dvEmissive = vec3(0.0);
float dvTranslucency = vTexUv.y;
`;

function createGrassMaterial(game, trampleAt) {
  const { textures } = game;
  const material = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, fog: false });
  material.defines = { DV_TRANSLUCENT: '' };
  const own = {
    tAlbedo: { value: textures.albedo },
    uGrassLayer: { value: textures.layer('grass') },
    uTrampleAt: { value: trampleAt },
  };
  material.onBeforeCompile = (shader) => {
    patchWorldShader(shader, game.render.uniforms, {
      uniforms: own,
      vertexPars: VERTEX_PARS,
      place: PLACE,
      displace: DISPLACE,
      varyings: VARYINGS,
      fragmentPars: FRAGMENT_PARS,
      surface: SURFACE,
    });
  };
  material.customProgramCacheKey = () => 'dv-foliage';
  return material;
}

const patchKey = (px, pz) => `${px},${pz}`;

export class Foliage {
  constructor(game) {
    this.game = game;
    this.trampleAt = new THREE.Vector3();
    this.geometry = buildTuftGeometry();
    this.offsets = this.geometry.getAttribute('aOffset');
    this.tufts = this.geometry.getAttribute('aTuft');
    this.mesh = new THREE.Mesh(this.geometry, createGrassMaterial(game, this.trampleAt));
    game.render.worldMaterials.push(this.mesh.material);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    game.scene.add(this.mesh);

    this.patches = new Map();
    this.queue = [];
    this.centerX = null;
    this.centerZ = null;
    this.time = 0;
    this.nextRetry = 0;
    this.dirty = false;
    const onEdit = ({ x, z }) => this.requeue(Math.floor(x / PATCH), Math.floor(z / PATCH));
    game.events.on('block:broken', onEdit);
    game.events.on('block:placed', onEdit);
  }

  update(dt) {
    const pos = this.game.player.position;
    this.trampleAt.copy(pos);
    this.time += dt;
    const px = Math.floor(pos.x / PATCH);
    const pz = Math.floor(pos.z / PATCH);
    if (px !== this.centerX || pz !== this.centerZ) {
      this.centerX = px;
      this.centerZ = pz;
      this.refreshArea(pos);
    }
    if (this.queue.length === 0 && this.time >= this.nextRetry) this.retryIncomplete();
    for (let i = 0; i < SCANS_PER_FRAME && this.queue.length > 0; i++) {
      const patch = this.patches.get(this.queue.shift());
      if (!patch) continue;
      this.scan(patch);
      this.dirty = true;
    }
    if (this.dirty) this.upload();
  }

  // Keeps every patch whose square comes within RADIUS of the player; new ones are queued nearest first.
  refreshArea(pos) {
    const reach = Math.ceil(RADIUS / PATCH);
    const wanted = new Set();
    const added = [];
    for (let dz = -reach; dz <= reach; dz++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const px = this.centerX + dx;
        const pz = this.centerZ + dz;
        const nx = Math.max(px * PATCH, Math.min(pos.x, (px + 1) * PATCH)) - pos.x;
        const nz = Math.max(pz * PATCH, Math.min(pos.z, (pz + 1) * PATCH)) - pos.z;
        const dist = Math.hypot(nx, nz);
        if (dist > RADIUS) continue;
        const key = patchKey(px, pz);
        wanted.add(key);
        if (!this.patches.has(key)) {
          this.patches.set(key, this.newPatch(px, pz));
          added.push({ key, dist });
        }
      }
    }
    for (const key of this.patches.keys()) {
      if (wanted.has(key)) continue;
      this.patches.delete(key);
      this.dirty = true;
    }
    added.sort((a, b) => a.dist - b.dist);
    this.queue = this.queue.filter((key) => wanted.has(key)).concat(added.map((a) => a.key));
  }

  newPatch(px, pz) {
    const size = PATCH * PATCH * TUFTS_PER_BLOCK * 4;
    return { px, pz, count: 0, complete: false, offsets: new Float32Array(size), tufts: new Float32Array(size) };
  }

  requeue(px, pz) {
    const key = patchKey(px, pz);
    if (this.patches.has(key) && !this.queue.includes(key)) this.queue.unshift(key);
  }

  retryIncomplete() {
    for (const [key, patch] of this.patches) if (!patch.complete) this.queue.push(key);
    this.nextRetry = this.time + RETRY_SECONDS;
  }

  scan(patch) {
    const { world } = this.game;
    let n = 0;
    patch.complete = true;
    for (let dz = 0; dz < PATCH; dz++) {
      for (let dx = 0; dx < PATCH; dx++) {
        const x = patch.px * PATCH + dx;
        const z = patch.pz * PATCH + dz;
        if (!world.isLoaded(x, z)) {
          patch.complete = false;
          continue;
        }
        const y = this.grassTop(x, z);
        if (y < 0) continue;
        const sky = world.skyExposed(x, y + 1, z) ? 1 : UNDER_CANOPY_SKY;
        for (let i = 0; i < TUFTS_PER_BLOCK; i++, n++) {
          const r = (k) => hash(x, z, i * 8 + k);
          const o = n * 4;
          patch.offsets[o] = x + 0.5 + (r(0) - 0.5) * 2 * BLOCK_JITTER;
          patch.offsets[o + 1] = y + 1;
          patch.offsets[o + 2] = z + 0.5 + (r(1) - 0.5) * 2 * BLOCK_JITTER;
          patch.offsets[o + 3] = r(2) * Math.PI * 2;
          patch.tufts[o] = r(3);
          patch.tufts[o + 1] = SCALE_MIN + (SCALE_MAX - SCALE_MIN) * r(4);
          patch.tufts[o + 2] = r(5);
          patch.tufts[o + 3] = sky;
        }
      }
    }
    patch.count = n;
  }

  // The top grass block of a column with open air above it, looking under tree canopies; -1 if none.
  grassTop(x, z) {
    const { world } = this.game;
    let y = world.surfaceY(x, z);
    let id = world.getId(x, y, z);
    if (CANOPY.has(id)) {
      const floor = y - CANOPY_SCAN;
      while (y > floor && (CANOPY.has(id) || id === BLOCK.AIR)) id = world.getId(x, --y, z);
    }
    if (id !== BLOCK.GRASS || world.getId(x, y + 1, z) !== BLOCK.AIR) return -1;
    return y;
  }

  upload() {
    let n = 0;
    for (const patch of this.patches.values()) {
      const count = Math.min(patch.count, MAX_TUFTS - n);
      this.offsets.array.set(patch.offsets.subarray(0, count * 4), n * 4);
      this.tufts.array.set(patch.tufts.subarray(0, count * 4), n * 4);
      n += count;
    }
    for (const attr of [this.offsets, this.tufts]) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, n * 4);
      attr.needsUpdate = true;
    }
    this.geometry.instanceCount = n;
    this.dirty = false;
  }
}
