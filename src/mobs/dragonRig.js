// Rig helpers for the dragon: a skeleton built from bind-pose joint positions (every bone starts with
// identity rotation, so poses rotate about model axes), rigid parts glued to one bone, and merging
// parts that share a material into one skinned mesh (one draw call each).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MAX_INFLUENCES, writeSkin } from './dragonLoft.js';

const Y_AXIS = new THREE.Vector3(0, 1, 0);

export class SkeletonBuilder {
  constructor() {
    this.bones = [];
    this.bind = [];
  }

  // pos: bind position in model space. Returns the bone index.
  add(name, parent, pos) {
    const bone = new THREE.Bone();
    bone.name = name;
    bone.position.copy(pos);
    if (parent !== null) {
      bone.position.sub(this.bind[parent]);
      this.bones[parent].add(bone);
    }
    this.bones.push(bone);
    this.bind.push(pos.clone());
    return this.bones.length - 1;
  }
}

// Every vertex of geometry follows the given skin ([[bone, weight], ...]).
export function skinPart(geometry, skin) {
  const n = geometry.attributes.position.count;
  const indices = new Uint16Array(n * MAX_INFLUENCES);
  const weights = new Float32Array(n * MAX_INFLUENCES);
  for (let k = 0; k < n; k++) writeSkin(indices, weights, k, skin);
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(indices, MAX_INFLUENCES));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(weights, MAX_INFLUENCES));
  return geometry;
}

// Vertex colours: colorAt(t) for t = 0 at the base (min uv.y) .. 1 at the tip.
export function paintPart(geometry, colorAt) {
  const uv = geometry.attributes.uv;
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < uv.count; i++) {
    lo = Math.min(lo, uv.getY(i));
    hi = Math.max(hi, uv.getY(i));
  }
  const colors = new Float32Array(uv.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < uv.count; i++) {
    c.copy(colorAt((uv.getY(i) - lo) / (hi - lo || 1)));
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

// Linear-space colour from sRGB components.
export const srgb = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);

// A cone (or tapered cylinder, r0 at the base) from base along dir. flat < 1 thins it along local x,
// which stays lateral for directions in the y-z plane (blades along the spine).
export function spikeGeometry(base, dir, length, r0, r1 = 0, flat = 1, radial = 7) {
  const g = new THREE.CylinderGeometry(r1, r0, length, radial, 1);
  g.translate(0, length / 2, 0);
  g.scale(flat, 1, 1);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y_AXIS, dir.clone().normalize()));
  g.translate(base.x, base.y, base.z);
  return g;
}

export function sphereGeometry(center, radius, scale = null) {
  const g = new THREE.SphereGeometry(radius, 16, 12);
  if (scale) g.scale(scale.x, scale.y, scale.z);
  g.translate(center.x, center.y, center.z);
  return g;
}

const KEEP = new Set(['position', 'normal', 'uv', 'color', 'skinIndex', 'skinWeight']);

function clean(geometry) {
  const g = geometry.index ? geometry : geometry.toNonIndexed();
  for (const name of Object.keys(g.attributes)) if (!KEEP.has(name)) g.deleteAttribute(name);
  return g;
}

export function skinnedMesh(name, parts, material, skeleton) {
  const geometry = mergeGeometries(parts.map(clean), false);
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.name = name;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  // Bounds of a skinned mesh do not follow its bones; the dragon is a single large object anyway.
  mesh.frustumCulled = false;
  mesh.bind(skeleton, new THREE.Matrix4());
  return mesh;
}
