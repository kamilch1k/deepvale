// Mean albedo of each block's texture (linear colour), read once from the loaded texture array data,
// so dust and puffs take the colour of the block they come from.
import * as THREE from 'three';
import { BLOCK } from '../blocks/registry.js';
import { layerOf, TEX_SIZE } from '../blocks/textures.js';

// Every this-many-th texel is averaged: plenty for a mean colour.
const SAMPLE_STEP = 97;
const LAYER_TEXELS = TEX_SIZE * TEX_SIZE;
const FALLBACK = new THREE.Color(0.45, 0.4, 0.34);
// Grass breaks into soil, not into its grassy side.
const DUST_FACE = { [BLOCK.GRASS]: 'bottom' };

// The texture layer a block's debris and dust show.
export const debrisLayer = (blockId) => layerOf(blockId, DUST_FACE[blockId] ?? 'side');

export class BlockColors {
  constructor(textures) {
    this.data = textures.albedo.image.data;
    this.cache = new Map();
  }

  of(blockId) {
    let color = this.cache.get(blockId);
    if (color) return color;
    const layer = debrisLayer(blockId);
    color = layer < 0 ? FALLBACK : this.mean(layer);
    this.cache.set(blockId, color);
    return color;
  }

  mean(layer) {
    const base = layer * LAYER_TEXELS * 4;
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    for (let i = 0; i < LAYER_TEXELS; i += SAMPLE_STEP) {
      const k = base + i * 4;
      if (this.data[k + 3] < 128) continue;
      r += this.data[k];
      g += this.data[k + 1];
      b += this.data[k + 2];
      n++;
    }
    if (!n) return FALLBACK;
    return new THREE.Color().setRGB(r / n / 255, g / n / 255, b / n / 255, THREE.SRGBColorSpace);
  }
}
