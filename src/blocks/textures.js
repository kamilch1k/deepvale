// Block texture arrays built from public/tex (made by tools/build_textures.py).
// Layer index = position in public/tex/layers.json. The mesher worker fetches the same file (or calls
// fetchLayerNames / setLayerNames here) so the indices it writes into aLayer match these arrays.
// Images are flipped on upload so v = 1 is the top edge of the source image, like a normal three.js texture.
// Cutout albedos keep straight (unpremultiplied) alpha with colour bled into the holes, so mips do not
// darken leaf edges. Mips still average alpha down: alpha-test at CUTOUT_ALPHA_CUTOFF with a mip-aware
// boost (see render/chunkMaterial.js) keeps thin leaves and grass from thinning out with distance.
import * as THREE from 'three';
import { BLOCKS, faceTexture } from './registry.js';

export const TEX_SIZE = 512;
export const CUTOUT_ALPHA_CUTOFF = 0.5;
const TEX_DIR = `${import.meta.env?.BASE_URL ?? '/'}tex/`;
const LAYER_BYTES = TEX_SIZE * TEX_SIZE * 4;
const FACES = { top: 0, bottom: 1, side: 2 };
const PNG_SIGNATURE_BYTES = 8;
const PNG_RGBA = 6;

let faceLayers = new Int16Array(0);

// Map every block face to its layer index. Throws if the registry uses a name the build did not make.
export function setLayerNames(names) {
  const index = new Map(names.map((n, i) => [n, i]));
  faceLayers = new Int16Array(BLOCKS.length * 3).fill(-1);
  for (const block of BLOCKS) {
    if (!block.tex) continue;
    for (const [face, slot] of Object.entries(FACES)) {
      const name = faceTexture(block, face);
      if (!index.has(name)) throw new Error(`texture layer "${name}" (${block.name}) is not in layers.json`);
      faceLayers[block.id * 3 + slot] = index.get(name);
    }
  }
}

export async function fetchLayerNames() {
  const list = await (await fetch(`${TEX_DIR}layers.json`)).json();
  const names = list.map((entry) => entry.name);
  setLayerNames(names);
  return names;
}

// Layer index for a block face: 'top', 'bottom', anything else is a side. -1 for blocks without texture.
export function layerOf(blockId, face) {
  return faceLayers[blockId * 3 + (FACES[face] ?? FACES.side)];
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

// Minimal decoder for the 8-bit RGBA PNGs the build writes. A 2D canvas would premultiply alpha and
// lose the bled colour under transparent texels, so cutout layers are decoded here instead.
async function decodePng(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const idat = [];
  let width = 0;
  let height = 0;
  for (let pos = PNG_SIGNATURE_BYTES; pos < bytes.length;) {
    const length = view.getUint32(pos);
    const type = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8));
    if (type === 'IHDR') {
      width = view.getUint32(pos + 8);
      height = view.getUint32(pos + 12);
      if (bytes[pos + 16] !== 8 || bytes[pos + 17] !== PNG_RGBA || bytes[pos + 20] !== 0) {
        throw new Error('textures: cutout PNGs must be 8-bit RGBA, not interlaced');
      }
    } else if (type === 'IDAT') {
      idat.push(bytes.subarray(pos + 8, pos + 8 + length));
    } else if (type === 'IEND') {
      break;
    }
    pos += length + 12;
  }
  const stream = new Blob(idat).stream().pipeThrough(new DecompressionStream('deflate'));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());
  const stride = width * 4;
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const row = y * stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= 4 ? out[row + i - 4] : 0;
      const b = y > 0 ? out[row - stride + i] : 0;
      const c = i >= 4 && y > 0 ? out[row - stride + i - 4] : 0;
      let v = raw[src + i];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) v += paeth(a, b, c);
      out[row + i] = v;
    }
  }
  return { width, height, data: out };
}

function flipRows(data, width, height) {
  const stride = width * 4;
  const out = new Uint8Array(data.length);
  for (let y = 0; y < height; y++) out.set(data.subarray(y * stride, (y + 1) * stride), (height - 1 - y) * stride);
  return out;
}

let scratch = null;

async function readJpeg(blob) {
  const bitmap = await createImageBitmap(blob, {
    imageOrientation: 'flipY',
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  scratch ??= new OffscreenCanvas(TEX_SIZE, TEX_SIZE).getContext('2d', { willReadFrequently: true });
  scratch.drawImage(bitmap, 0, 0);
  bitmap.close();
  return scratch.getImageData(0, 0, TEX_SIZE, TEX_SIZE).data;
}

async function readLayerImage(file) {
  const response = await fetch(TEX_DIR + file);
  if (!response.ok) throw new Error(`textures: ${file} ${response.status}`);
  if (!file.endsWith('.png')) return readJpeg(await response.blob());
  const png = await decodePng(await response.arrayBuffer());
  if (png.width !== TEX_SIZE || png.height !== TEX_SIZE) throw new Error(`textures: ${file} is not ${TEX_SIZE}px`);
  return flipRows(png.data, png.width, png.height);
}

function arrayTexture(data, depth, colorSpace) {
  const tex = new THREE.DataArrayTexture(data, TEX_SIZE, TEX_SIZE, depth);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export class BlockTextures {
  constructor() {
    this.albedo = null;
    this.normal = null;
    this.orm = null;
    // layers.json entries ({name, albedo, normal, orm, cutout, emissive?}) in layer order.
    this.layers = [];
    this.layerNames = [];
    this.index = new Map();
  }

  async load() {
    this.layers = await (await fetch(`${TEX_DIR}layers.json`)).json();
    this.layerNames = this.layers.map((entry) => entry.name);
    this.index = new Map(this.layerNames.map((name, i) => [name, i]));
    setLayerNames(this.layerNames);
    const depth = this.layers.length;
    const maps = {
      albedo: new Uint8Array(LAYER_BYTES * depth),
      normal: new Uint8Array(LAYER_BYTES * depth),
      orm: new Uint8Array(LAYER_BYTES * depth),
    };
    await Promise.all(this.layers.flatMap((entry, i) =>
      Object.keys(maps).map(async (key) => maps[key].set(await readLayerImage(entry[key]), i * LAYER_BYTES))));
    this.albedo = arrayTexture(maps.albedo, depth, THREE.SRGBColorSpace);
    this.normal = arrayTexture(maps.normal, depth, THREE.NoColorSpace);
    this.orm = arrayTexture(maps.orm, depth, THREE.NoColorSpace);
  }

  layer(name) {
    const i = this.index.get(name);
    if (i === undefined) throw new Error(`textures: no layer "${name}"`);
    return i;
  }

  setAnisotropy(n) {
    for (const tex of [this.albedo, this.normal, this.orm]) {
      tex.anisotropy = n;
      tex.needsUpdate = true;
    }
  }
}
