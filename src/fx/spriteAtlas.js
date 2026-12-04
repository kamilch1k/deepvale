// Procedural sprite atlas, one row of square tiles: soft blob, billowing smoke, flame tongue, spark.
// Shapes come from fractal value noise so smoke and flames have ragged, natural edges.
import * as THREE from 'three';
import { Rng } from '../core/rng.js';

export const TILE = { soft: 0, smoke: 1, flame: 2, spark: 3 };
export const TILE_COUNT = 4;
const SIZE = 128;
const SEED = 0xf1a3e;
const GRID = 8;
const OCTAVES = 4;

function makeNoise() {
  const rng = new Rng(SEED);
  const n = GRID * 2 ** OCTAVES;
  const table = Float32Array.from({ length: n * n }, () => rng.next());
  const at = (x, y, period) => table[(((y % period) + period) % period) * n + (((x % period) + period) % period)];
  const smooth = (t) => t * t * (3 - 2 * t);
  const value = (u, v, period) => {
    const x = u * period;
    const y = v * period;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = smooth(x - ix);
    const fy = smooth(y - iy);
    const a = at(ix, iy, period) + (at(ix + 1, iy, period) - at(ix, iy, period)) * fx;
    const b = at(ix, iy + 1, period) + (at(ix + 1, iy + 1, period) - at(ix, iy + 1, period)) * fx;
    return a + (b - a) * fy;
  };
  // Tileable fbm in 0..1 over the unit square.
  return (u, v) => {
    let sum = 0;
    let amp = 0.5;
    for (let o = 0; o < OCTAVES; o++) {
      sum += value(u, v, GRID * 2 ** o) * amp;
      amp *= 0.5;
    }
    return sum / (1 - 0.5 ** OCTAVES);
  };
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smoothstep = (a, b, v) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// Each shader returns [brightness 0..1, alpha 0..1] at tile coords (u, v) in 0..1, v up.
const SHAPES = [
  (u, v) => {
    const r = Math.hypot(u - 0.5, v - 0.5) * 2;
    return [1, Math.exp(-r * r * 4) * (1 - smoothstep(0.85, 1, r))];
  },
  (u, v, noise) => {
    const r = Math.hypot(u - 0.5, v - 0.5) * 2;
    const n = noise(u, v);
    const body = 1 - smoothstep(0.35 + n * 0.35, 1, r + (n - 0.5) * 0.5);
    return [0.75 + n * 0.25, body * (0.55 + n * 0.45)];
  },
  (u, v, noise) => {
    // A tongue: wide at the base, licking up to a ragged tip.
    const n = noise(u * 0.7 + 0.13, v * 0.9);
    const width = 0.42 * (1 - v) ** 0.7 * (0.75 + n * 0.5) + 0.02;
    const dx = Math.abs(u - 0.5 + (n - 0.5) * 0.25 * v);
    const side = 1 - smoothstep(width * 0.55, width, dx);
    const ends = smoothstep(0, 0.12, v) * (1 - smoothstep(0.7 + n * 0.2, 1, v));
    const core = 1 - smoothstep(0, width * 0.8, dx);
    return [0.55 + core * 0.45, side * ends];
  },
  (u, v) => {
    const r = Math.hypot(u - 0.5, v - 0.5) * 2;
    return [1, Math.exp(-r * r * 18) + Math.exp(-r * r * 3) * 0.25];
  },
];

function buildAtlas() {
  const noise = makeNoise();
  const width = SIZE * TILE_COUNT;
  const data = new Uint8Array(width * SIZE * 4);
  for (let t = 0; t < TILE_COUNT; t++) {
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const [lum, alpha] = SHAPES[t]((x + 0.5) / SIZE, (y + 0.5) / SIZE, noise);
        const i = (y * width + t * SIZE + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = Math.round(clamp01(lum) * 255);
        data[i + 3] = Math.round(clamp01(alpha) * 255);
      }
    }
  }
  const tex = new THREE.DataTexture(data, width, SIZE);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

let atlas = null;

// The one atlas texture every sprite user shares (smoke and glow layers, the held torch flame).
export function spriteAtlas() {
  atlas ??= buildAtlas();
  return atlas;
}
