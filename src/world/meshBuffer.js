// Growable per-bucket vertex streams the mesher writes quads into (see ARCHITECTURE.md, worker protocol).
import { HEIGHT } from './constants.js';

const NORMAL_BYTE = 127;
const INITIAL_QUADS = 4096;

// Growable vertex streams for one render bucket; result() copies out transferable arrays.
export class GeometryBuffer {
  constructor() {
    this.capacity = 0;
    this.grow(INITIAL_QUADS);
    this.reset();
  }

  reset() {
    this.quads = 0;
    this.minY = HEIGHT;
    this.maxY = 0;
  }

  grow(quads) {
    const resize = (Type, old, perQuad) => {
      const a = new Type(quads * perQuad);
      if (old) a.set(old);
      return a;
    };
    this.position = resize(Float32Array, this.position, 12);
    this.normal = resize(Int8Array, this.normal, 12);
    this.uv = resize(Float32Array, this.uv, 8);
    this.layer = resize(Float32Array, this.layer, 4);
    this.shade = resize(Uint8Array, this.shade, 16);
    this.flip = resize(Uint8Array, this.flip, 1);
    this.capacity = quads;
  }

  quad(p, nx, ny, nz, uv, layer, ao, skyLight, block, flags, flip) {
    if (this.quads === this.capacity) this.grow(this.capacity * 2);
    const q = this.quads++;
    const v = q * 4;
    this.position.set(p, v * 3);
    this.uv.set(uv, v * 2);
    this.flip[q] = flip ? 1 : 0;
    for (let k = 0; k < 4; k++) {
      const n = (v + k) * 3;
      this.normal[n] = Math.round(nx * NORMAL_BYTE);
      this.normal[n + 1] = Math.round(ny * NORMAL_BYTE);
      this.normal[n + 2] = Math.round(nz * NORMAL_BYTE);
      this.layer[v + k] = layer;
      const s = (v + k) * 4;
      this.shade[s] = ao[k];
      this.shade[s + 1] = skyLight[k];
      this.shade[s + 2] = block[k];
      this.shade[s + 3] = flags[k];
      const y = p[k * 3 + 1];
      if (y < this.minY) this.minY = y;
      if (y > this.maxY) this.maxY = y;
    }
  }

  result() {
    const quads = this.quads;
    if (!quads) return null;
    const index = new Uint32Array(quads * 6);
    for (let q = 0; q < quads; q++) {
      const v = q * 4;
      const o = q * 6;
      // Split along the diagonal with the closer shading so AO gradients stay symmetric.
      const a = this.flip[q] ? v + 1 : v;
      const b = this.flip[q] ? v + 2 : v + 1;
      const c = this.flip[q] ? v + 3 : v + 2;
      const d = this.flip[q] ? v : v + 3;
      index[o] = a;
      index[o + 1] = b;
      index[o + 2] = c;
      index[o + 3] = a;
      index[o + 4] = c;
      index[o + 5] = d;
    }
    const verts = quads * 4;
    return {
      position: this.position.slice(0, verts * 3),
      normal: this.normal.slice(0, verts * 3),
      uv: this.uv.slice(0, verts * 2),
      layer: this.layer.slice(0, verts),
      shade: this.shade.slice(0, verts * 4),
      index,
      bounds: [this.minY, this.maxY],
    };
  }
}
