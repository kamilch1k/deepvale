// Short animal coat textures, drawn once at startup: thousands of fine hair strokes running along v
// (body parts map v along their length, so hair flows down legs and back along the body). Gives a
// greyscale albedo detail map (multiplies vertex colours) and a matching tangent-space normal map.
import * as THREE from 'three';
import { Rng } from '../core/rng.js';

const SIZE = 256;
const STRANDS = 9000;
const STRAND_LENGTH = [6, 16];
const STRAND_SLANT = 0.25;
const BUMP = 1.5;
const ALBEDO_LOW = 0.8;
const ALBEDO_RANGE = 0.2;
const SEED = 0x5eed;

function strandField(rng) {
  const h = new Float32Array(SIZE * SIZE);
  for (let s = 0; s < STRANDS; s++) {
    let x = rng.next() * SIZE;
    let y = rng.next() * SIZE;
    const len = rng.range(STRAND_LENGTH[0], STRAND_LENGTH[1]);
    const slant = rng.range(-STRAND_SLANT, STRAND_SLANT);
    const strength = rng.range(0.4, 1);
    // Each hair is brightest at its root and thins toward the tip.
    for (let i = 0; i < len; i++) {
      const xi = ((Math.floor(x) % SIZE) + SIZE) % SIZE;
      const yi = ((Math.floor(y) % SIZE) + SIZE) % SIZE;
      const v = strength * (1 - i / len);
      const k = xi + yi * SIZE;
      h[k] = Math.max(h[k], v);
      x += slant;
      y += 1;
    }
  }
  return h;
}

function dataTexture(data, colorSpace) {
  const tex = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = colorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

let cached = null;

/** {albedo, normal} textures, built on first use and shared by every animal. */
export function furTextures() {
  if (cached) return cached;
  const h = strandField(new Rng(SEED));
  const albedo = new Uint8Array(SIZE * SIZE * 4);
  const normal = new Uint8Array(SIZE * SIZE * 4);
  const at = (x, y) => h[((x + SIZE) % SIZE) + ((y + SIZE) % SIZE) * SIZE];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = (x + y * SIZE) * 4;
      const a = 255 * (ALBEDO_LOW + ALBEDO_RANGE * h[x + y * SIZE]);
      albedo[i] = a;
      albedo[i + 1] = a;
      albedo[i + 2] = a;
      albedo[i + 3] = 255;
      const dx = (at(x + 1, y) - at(x - 1, y)) * BUMP;
      const dy = (at(x, y + 1) - at(x, y - 1)) * BUMP;
      const inv = 1 / Math.hypot(dx, dy, 1);
      normal[i] = 127.5 + 127.5 * -dx * inv;
      normal[i + 1] = 127.5 + 127.5 * -dy * inv;
      normal[i + 2] = 127.5 + 127.5 * inv;
      normal[i + 3] = 255;
    }
  }
  cached = {
    albedo: dataTexture(albedo, THREE.SRGBColorSpace),
    normal: dataTexture(normal, THREE.NoColorSpace),
  };
  return cached;
}
