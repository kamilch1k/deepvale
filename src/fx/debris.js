// Block debris: small tumbling cubes textured with the broken block's own albedo, bouncing on the
// voxel world, in one pooled InstancedMesh that casts and takes shadows.
import * as THREE from 'three';
import { debrisLayer } from './blockColors.js';

const MAX = 384;
const GRAVITY = 22;
const BOUNCE = 0.3;
const GROUND_FRICTION = 0.55;
const AIR_DRAG = 0.4;
const REST_SPEED = 0.6;
const SPIN = 14;
const LIFE_MIN = 1.1;
const LIFE_SPAN = 1.0;
const SHRINK_START = 0.75;
// How many world blocks one texture repeat covers, so chips show the block at its true texel size.
const TEX_BLOCKS = 2;

const matrix = new THREE.Matrix4();
const quat = new THREE.Quaternion();
const euler = new THREE.Euler();
const pos = new THREE.Vector3();
const scale = new THREE.Vector3();

export class Debris {
  constructor(game, material) {
    this.world = game.world;
    this.count = 0;
    this.state = new Float32Array(MAX * 12);
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    this.layers = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('aLayerUv', this.layers);
    this.mesh = new THREE.InstancedMesh(geometry, material, MAX);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    (game.scene ?? game.render.scene).add(this.mesh);
  }

  // State per piece: x y z, vx vy vz, rx ry rz, size, age, life.
  spawn(x, y, z, vx, vy, vz, size, blockId) {
    if (this.count === MAX) return;
    const i = this.count++;
    this.state.set([x, y, z, vx, vy, vz, Math.random() * 6, Math.random() * 6, Math.random() * 6, size, 0,
      LIFE_MIN + Math.random() * LIFE_SPAN], i * 12);
    this.layers.array.set([Math.max(0, debrisLayer(blockId)), Math.random(), Math.random(), size / TEX_BLOCKS], i * 4);
  }

  remove(i) {
    const last = --this.count;
    if (i === last) return;
    this.state.copyWithin(i * 12, last * 12, last * 12 + 12);
    this.layers.array.copyWithin(i * 4, last * 4, last * 4 + 4);
  }

  // Moves one axis; on hitting a solid cell the piece bounces back on that axis.
  move(s, o, axis, dt) {
    const p = s[o + axis];
    const next = p + s[o + 3 + axis] * dt;
    const x = axis === 0 ? next : s[o];
    const y = axis === 1 ? next : s[o + 1];
    const z = axis === 2 ? next : s[o + 2];
    if (!this.world.isSolid(Math.floor(x), Math.floor(y), Math.floor(z))) {
      s[o + axis] = next;
      return false;
    }
    s[o + 3 + axis] *= -BOUNCE;
    return true;
  }

  update(dt) {
    const s = this.state;
    for (let i = this.count - 1; i >= 0; i--) {
      const o = i * 12;
      s[o + 10] += dt;
      if (s[o + 10] >= s[o + 11]) this.remove(i);
    }
    const drag = Math.exp(-AIR_DRAG * dt);
    for (let i = 0; i < this.count; i++) {
      const o = i * 12;
      s[o + 4] -= GRAVITY * dt;
      s[o + 3] *= drag;
      s[o + 5] *= drag;
      this.move(s, o, 0, dt);
      this.move(s, o, 2, dt);
      const landed = this.move(s, o, 1, dt) && s[o + 4] > 0;
      if (landed) {
        s[o + 3] *= GROUND_FRICTION;
        s[o + 5] *= GROUND_FRICTION;
        if (Math.abs(s[o + 4]) < REST_SPEED) s[o + 4] = 0;
      }
      const speed = Math.abs(s[o + 3]) + Math.abs(s[o + 5]) + Math.abs(s[o + 4]);
      const spin = Math.min(speed, 1) * SPIN * dt;
      s[o + 6] += spin;
      s[o + 7] += spin * 0.7;
      s[o + 8] += spin * 0.4;

      const t = s[o + 10] / s[o + 11];
      const shrink = t < SHRINK_START ? 1 : 1 - (t - SHRINK_START) / (1 - SHRINK_START);
      const size = s[o + 9] * shrink;
      quat.setFromEuler(euler.set(s[o + 6], s[o + 7], s[o + 8]));
      matrix.compose(pos.set(s[o], s[o + 1] + size * 0.5, s[o + 2]), quat, scale.set(size, size, size));
      this.mesh.setMatrixAt(i, matrix);
    }
    this.mesh.count = this.count;
    if (this.count === 0) return;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.layers.needsUpdate = true;
  }
}
