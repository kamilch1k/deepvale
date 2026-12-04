// Far terrain: a coarse heightfield of the same generator from the edge of the streamed chunks out to
// FAR_RADIUS, so the land runs on to a real horizon instead of ending in fog. Colours are the mean
// albedo of each column's surface block (forests get their canopy); it is rebuilt in time slices
// whenever the camera has moved RECENTRE metres from the grid centre.
import * as THREE from 'three';
import { BLOCK, BLOCKS, faceTexture } from '../blocks/registry.js';
import { SEA_LEVEL, CHUNK } from '../world/constants.js';
import { BIOME, surfaceBlocks } from '../world/generator.js';
import { TREE_LINE } from '../world/trees.js';
import { hash2 } from '../core/rng.js';
import { patchWorldShader, glf, glv3 } from './worldShader.js';

export const FAR_RADIUS = 640;
const SPACING = 8;
const GRID = (2 * FAR_RADIUS) / SPACING + 1;
const RECENTRE = 96;
const ROWS_PER_FRAME = 16;
// Chunks are meshed out to at least (viewDistance - 1) chunks; inside that the far terrain is hidden,
// and over the overlap band it sinks under the real terrain so the two never fight.
const INNER_MARGIN = CHUNK;
const SINK_DEPTH = 6;
const SINK_BAND = 2 * CHUNK;
// The surface slope over a grid step understates block-to-block cliffs.
const SLOPE_GAIN = 1.5;
const WATER_Y = SEA_LEVEL - 0.15;
const WATER_COLOR = [0.012, 0.03, 0.04];
const WATER_ROUGHNESS = 0.12;
const LAND_ROUGHNESS = 0.92;
// Tree cover by biome: [share of the ground hidden by canopy, canopy height above ground].
const CANOPY = {
  [BIOME.FOREST]: [0.85, 7],
  [BIOME.PINE]: [0.8, 10],
  [BIOME.SWAMP]: [0.15, 5],
  [BIOME.PLAINS]: [0.06, 6],
  [BIOME.MOUNTAIN]: [0.25, 8],
};
const CANOPY_MOTTLE = 0.25;
const CANOPY_SHADE = 0.7;
const COLOUR_SAMPLE_STEP = 7;

const VERTEX_PARS = /* glsl */ `
attribute vec4 aColor;
uniform float uInner;
varying vec4 vColor;
`;

const DISPLACE = /* glsl */ `
float dvRing = distance(dvWorld.xz, uCameraPos.xz);
dvOffset.y = -${glf(SINK_DEPTH)} * (1.0 - smoothstep(uInner, uInner + ${glf(SINK_BAND)}, dvRing));
`;

const VARYINGS = /* glsl */ `
vColor = aColor;
vWorldNormal = normal;
`;

const FRAGMENT_PARS = /* glsl */ `
uniform float uInner;
varying vec4 vColor;
`;

const SURFACE = /* glsl */ `
if (distance(vWorldPos.xz, uCameraPos.xz) < uInner) discard;
diffuseColor.rgb = mix(vColor.rgb, ${glv3(WATER_COLOR)}, vColor.a);
vec3 dvNw = normalize(vWorldNormal);
float dvSky = 1.0;
float dvBlockLight = 0.0;
float dvAo = 1.0;
float dvRoughness = mix(${glf(LAND_ROUGHNESS)}, ${glf(WATER_ROUGHNESS)}, vColor.a);
float dvMetalness = 0.0;
vec3 dvEmissive = vec3(0.0);
`;

const srgbToLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

// Mean linear albedo of a texture layer, weighted by alpha (so leaf holes do not count).
function layerMean(textures, name) {
  const data = textures.albedo.image.data;
  const size = textures.albedo.image.width;
  const base = textures.layer(name) * size * size * 4;
  const sum = [0, 0, 0];
  let weight = 0;
  for (let p = 0; p < size * size; p += COLOUR_SAMPLE_STEP) {
    const i = base + p * 4;
    const a = data[i + 3] / 255;
    for (let c = 0; c < 3; c++) sum[c] += srgbToLinear(data[i + c] / 255) * a;
    weight += a;
  }
  return sum.map((v) => v / Math.max(weight, 1e-6));
}

function buildPalette(textures) {
  const palette = new Map();
  for (const b of BLOCKS) {
    if (b.tex && b.shape === 'cube' && b.render === 'opaque') palette.set(b.id, layerMean(textures, faceTexture(b, 'top')));
  }
  palette.set(BLOCK.OAK_LEAVES, layerMean(textures, 'leaves').map((v) => v * CANOPY_SHADE));
  palette.set(BLOCK.PINE_NEEDLES, layerMean(textures, 'pine_leaves').map((v) => v * CANOPY_SHADE));
  return palette;
}

function buildMaterial(uniforms, inner) {
  const material = new THREE.MeshStandardMaterial({ fog: false });
  material.onBeforeCompile = (shader) => {
    patchWorldShader(shader, uniforms, {
      uniforms: { uInner: inner },
      vertexPars: VERTEX_PARS,
      displace: DISPLACE,
      varyings: VARYINGS,
      fragmentPars: FRAGMENT_PARS,
      surface: SURFACE,
    });
  };
  material.customProgramCacheKey = () => 'dv-far-terrain';
  return material;
}

export class FarTerrain {
  constructor(game, pipeline) {
    this.game = game;
    this.pipeline = pipeline;
    this.inner = { value: 0 };
    this.palette = buildPalette(game.textures);
    this.heights = new Float32Array(GRID * GRID);
    this.biomes = new Uint8Array(GRID * GRID);
    this.canopy = new Float32Array(GRID * GRID);
    this.geometry = this.createGeometry();
    this.mesh = new THREE.Mesh(this.geometry, buildMaterial(pipeline.uniforms, this.inner));
    pipeline.worldMaterials.push(this.mesh.material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    // Drawn after the chunks so the depth test rejects most of it inside the streamed area.
    this.mesh.renderOrder = 1;
    pipeline.scene.add(this.mesh);
    this.centre = null;
    this.build = null;
  }

  createGeometry() {
    const g = new THREE.BufferGeometry();
    const count = GRID * GRID;
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(count * 4), 4));
    return g;
  }

  update() {
    const terrain = this.game.world?.terrain;
    if (!terrain) return;
    const cam = this.pipeline.camera.position;
    this.inner.value = Math.max(this.pipeline.viewEdge - CHUNK - INNER_MARGIN, 0);
    const moved = this.centre ? Math.max(Math.abs(cam.x - this.centre.x), Math.abs(cam.z - this.centre.z)) : Infinity;
    if (!this.build && moved > RECENTRE) {
      const snap = (v) => Math.round(v / SPACING) * SPACING;
      this.build = { x: snap(cam.x), z: snap(cam.z), row: 0 };
    }
    if (this.build) this.step(terrain);
  }

  // Samples a few grid rows per frame; the mesh switches to the new grid once all rows are in.
  step(terrain) {
    const b = this.build;
    const x0 = b.x - FAR_RADIUS;
    const z0 = b.z - FAR_RADIUS;
    const end = Math.min(GRID, b.row + ROWS_PER_FRAME);
    for (let r = b.row; r < end; r++) {
      for (let c = 0; c < GRID; c++) {
        const i = c + r * GRID;
        const col = terrain.column(x0 + c * SPACING, z0 + r * SPACING);
        this.heights[i] = col.height;
        this.biomes[i] = col.biome;
        const [cover, lift] = col.height < TREE_LINE ? CANOPY[col.biome] ?? [0, 0] : [0, 0];
        this.canopy[i] = cover * lift;
      }
    }
    b.row = end;
    if (b.row < GRID) return;
    this.fill(terrain.seed, x0, z0);
    this.centre = { x: b.x, z: b.z };
    this.build = null;
    this.mesh.visible = true;
  }

  fill(seed, x0, z0) {
    const pos = this.geometry.getAttribute('position');
    const nor = this.geometry.getAttribute('normal');
    const col = this.geometry.getAttribute('aColor');
    const top = new Float32Array(GRID * GRID);
    for (let i = 0; i < top.length; i++) {
      const h = this.heights[i];
      top[i] = h < SEA_LEVEL ? WATER_Y : h + 1 + this.canopy[i];
    }
    const n = new THREE.Vector3();
    for (let r = 0; r < GRID; r++) {
      for (let c = 0; c < GRID; c++) {
        const i = c + r * GRID;
        const x = x0 + c * SPACING;
        const z = z0 + r * SPACING;
        const at = (cc, rr) => top[Math.min(GRID - 1, Math.max(0, cc)) + Math.min(GRID - 1, Math.max(0, rr)) * GRID];
        const dx = at(c + 1, r) - at(c - 1, r);
        const dz = at(c, r + 1) - at(c, r - 1);
        n.set(-dx, 2 * SPACING, -dz).normalize();
        pos.setXYZ(i, x, top[i], z);
        nor.setXYZ(i, n.x, n.y, n.z);
        this.colour(col, i, seed, x, z, Math.max(Math.abs(dx), Math.abs(dz)) / (2 * SPACING));
      }
    }
    for (const attr of [pos, nor, col]) attr.needsUpdate = true;
    if (!this.geometry.index) this.geometry.setIndex(this.gridIndex());
  }

  colour(attr, i, seed, x, z, slope) {
    const h = this.heights[i];
    if (h < SEA_LEVEL) {
      attr.setXYZW(i, 0, 0, 0, 1);
      return;
    }
    const biome = this.biomes[i];
    const [ground] = surfaceBlocks(biome, h, slope * SLOPE_GAIN, x, z, seed);
    const base = this.palette.get(ground) ?? this.palette.get(BLOCK.GRASS);
    const [cover] = h < TREE_LINE ? CANOPY[biome] ?? [0] : [0];
    const leaves = this.palette.get(biome === BIOME.PINE || biome === BIOME.MOUNTAIN ? BLOCK.PINE_NEEDLES : BLOCK.OAK_LEAVES);
    const mottle = 1 + (hash2(seed + 91, x, z) - 0.5) * 2 * CANOPY_MOTTLE * cover;
    attr.setXYZW(i, ...base.map((v, k) => (v + (leaves[k] - v) * cover) * mottle), 0);
  }

  gridIndex() {
    const index = new Uint32Array((GRID - 1) * (GRID - 1) * 6);
    let o = 0;
    for (let r = 0; r < GRID - 1; r++) {
      for (let c = 0; c < GRID - 1; c++) {
        const a = c + r * GRID;
        index.set([a, a + GRID, a + 1, a + 1, a + GRID, a + GRID + 1], o);
        o += 6;
      }
    }
    return new THREE.BufferAttribute(index, 1);
  }
}
