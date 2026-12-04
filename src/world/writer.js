// Chunk-clipped block writing shared by structures and trees.
import { hash3 } from '../core/rng.js';
import { BLOCK } from '../blocks/registry.js';
import { CHUNK, HEIGHT, pack } from './constants.js';

export const AXIS_Y = 0;
export const AXIS_X = 1;
export const AXIS_Z = 2;

const isFree = (raw) => raw === 0 || raw === BLOCK.TALL_GRASS || raw === BLOCK.POPPY || raw === BLOCK.BUTTERCUP
  || raw === BLOCK.OAK_LEAVES || raw === BLOCK.PINE_NEEDLES;

export class Writer {
  constructor(cells, cx, cz) {
    this.cells = cells;
    this.x0 = cx * CHUNK;
    this.z0 = cz * CHUNK;
    this.x1 = this.x0 + CHUNK - 1;
    this.z1 = this.z0 + CHUNK - 1;
  }

  at(x, y, z) {
    const lx = x - this.x0;
    const lz = z - this.z0;
    if (lx < 0 || lx >= CHUNK || lz < 0 || lz >= CHUNK || y < 0 || y >= HEIGHT) return -1;
    return lx + lz * CHUNK + y * CHUNK * CHUNK;
  }

  set(x, y, z, raw) {
    const i = this.at(x, y, z);
    if (i >= 0) this.cells[i] = raw;
  }

  setIfFree(x, y, z, raw) {
    const i = this.at(x, y, z);
    if (i >= 0 && isFree(this.cells[i])) this.cells[i] = raw;
  }

  overlaps(b) {
    return b.x1 >= this.x0 && b.x0 <= this.x1 && b.z1 >= this.z0 && b.z0 <= this.z1;
  }
}

// A run of logs (or timbers) from a to b, each turned along the run; extra is OR-ed into the state.
export function line(w, ax, ay, az, bx, by, bz, id, extra = 0) {
  const steps = Math.max(Math.abs(bx - ax), Math.abs(by - ay), Math.abs(bz - az), 1);
  const horiz = Math.abs(bx - ax) >= Math.abs(bz - az) ? AXIS_X : AXIS_Z;
  const axis = Math.abs(by - ay) * 2 >= Math.max(Math.abs(bx - ax), Math.abs(bz - az)) ? AXIS_Y : horiz;
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    w.set(Math.round(ax + (bx - ax) * t), Math.round(ay + (by - ay) * t), Math.round(az + (bz - az) * t), pack(id, axis | extra));
  }
}

// An ellipsoid of rx, ry whose surface is eaten away by up to `ragged` of its radius per cell.
export function blob(w, seed, x, y, z, rx, ry, id, ragged = 0.45) {
  const r = Math.ceil(rx);
  const ryc = Math.ceil(ry);
  for (let dy = -ryc; dy <= ryc; dy++) {
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const d = (dx * dx + dz * dz) / (rx * rx) + (dy * dy) / (ry * ry);
        if (d < 1 - hash3(seed, x + dx, y + dy, z + dz) * ragged) w.setIfFree(x + dx, y + dy, z + dz, id);
      }
    }
  }
}
