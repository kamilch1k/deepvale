// Pieces every held model shares: a shadow-receiving mesh and the leather lashing wound round a haft or grip.
import * as THREE from 'three';
import { GRIP_RADIUS } from './arm.js';
import { sweep, path } from './vmGeometry.js';

const LASHING_RIDGE = 0.0012;
const LASHING_TURNS = 40;

export function heldMesh(geometry, material) {
  const m = new THREE.Mesh(geometry, material);
  m.receiveShadow = true;
  return m;
}

// Leather wound round the handle line (along +Y) at height y.
export function lashing(mats, y, radius = GRIP_RADIUS * 1.35, height = 0.035) {
  const g = sweep(path([0, y - height / 2, 0], [0, y + height / 2, 0]), () => radius, {
    segments: 6, radial: 16, displace: (t, a) => LASHING_RIDGE * Math.sin(t * LASHING_TURNS + a),
  });
  return heldMesh(g, mats.leather);
}
