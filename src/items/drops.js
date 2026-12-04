// Dropped item entities (game.drops): small textured cubes for blocks, extruded icon cards for everything
// else. They fall and collide with the voxels, float in water, burn in lava, bob and spin, merge into
// stacks, fly to the player within MAGNET_RADIUS and are picked up, and despawn after LIFETIME.
import * as THREE from 'three';
import { BLOCKS, BLOCK } from '../blocks/registry.js';
import { layerOf } from '../blocks/textures.js';
import { moveBody } from '../player/shapes.js';
import { isBlock, stackSize } from './items.js';
import { createDropMeshes } from './dropMaterials.js';
import { localLightFor } from '../fx/localLight.js';

export const MAX_DROPS = 200;
const LIFETIME = 300;
const CUBE_SIZE = 0.25;
const CARD_SIZE = 0.4;
const HALF_WIDTH = 0.125;
const BODY_HEIGHT = 0.25;

const GRAVITY = 20;
const TERMINAL_SPEED = 30;
const GROUND_FRICTION = 8;
const AIR_DRAG = 0.3;
const WATER_RISE = 6;
const WATER_DRAG = 3;
const SPAWN_POP = 3;
const SPAWN_SPREAD = 1.2;

// Seconds before a fresh drop can be picked up (so broken blocks are seen to fall first).
const PICKUP_DELAY = 0.4;
const MAGNET_RADIUS = 1.6;
const MAGNET_SPEED = 8;
const PICKUP_RADIUS = 0.45;
// The player's body centre above the feet, where drops fly to.
const BODY_CENTRE = 0.9;

const MERGE_RADIUS = 0.8;
const MERGE_INTERVAL = 0.5;

const HOVER = 0.04;
const BOB_HEIGHT = 0.04;
const BOB_RATE = 2.4;
const SPIN_RATE = 1.3;
const CUBE_SHAPES = new Set(['cube', 'slab', 'stairs']);

const target = new THREE.Vector3();
const matrix = new THREE.Matrix4();
const rotation = new THREE.Quaternion();
const scale = new THREE.Vector3();
const place = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

const isCube = (item) => isBlock(item) && CUBE_SHAPES.has(BLOCKS[item].shape);

export class Drops {
  constructor(game) {
    this.game = game;
    this.list = [];
    this.pool = [];
    this.mergeTimer = 0;
    this.light = localLightFor(game);
    this.meshes = createDropMeshes(game.textures, MAX_DROPS, this.light);
    game.scene.add(this.meshes.cubes, this.meshes.cards);
  }

  // Spawns `count` of `item` at `pos`; without `vel` it pops up and out a little.
  // opts: {durability, pickupDelay}. Returns the entity, or null for nothing to drop.
  spawn(item, count, pos, vel, opts = {}) {
    if (!item || count <= 0) return null;
    if (this.list.length >= MAX_DROPS) this.remove(this.oldest());
    const d = this.pool.pop() ?? { pos: new THREE.Vector3(), vel: new THREE.Vector3() };
    d.item = item;
    d.count = count;
    d.durability = opts.durability;
    d.pickupDelay = opts.pickupDelay ?? PICKUP_DELAY;
    d.age = 0;
    d.phase = Math.random() * Math.PI * 2;
    d.onGround = false;
    d.cube = isCube(item);
    d.pos.copy(pos);
    d.pos.y -= BODY_HEIGHT / 2;
    if (vel) d.vel.copy(vel);
    else d.vel.set((Math.random() - 0.5) * SPAWN_SPREAD, SPAWN_POP, (Math.random() - 0.5) * SPAWN_SPREAD);
    if (!d.cube) d.cell = this.meshes.atlas.cellOf(item);
    this.list.push(d);
    this.dirty = true;
    return d;
  }

  oldest() {
    return this.list.reduce((a, b) => (b.age > a.age ? b : a));
  }

  remove(d) {
    const i = this.list.indexOf(d);
    this.list[i] = this.list[this.list.length - 1];
    this.list.pop();
    this.pool.push(d);
    this.dirty = true;
  }

  update(dt) {
    this.light.update(dt);
    const player = this.game.player;
    target.copy(player.position);
    target.y += BODY_CENTRE;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const d = this.list[i];
      d.age += dt;
      if (d.age > LIFETIME) this.remove(d);
      else if (!player.dead && this.attract(d, dt)) continue;
      else if (this.game.world.isLoaded(d.pos.x, d.pos.z)) this.simulate(d, dt);
    }
    this.mergeTimer += dt;
    if (this.mergeTimer >= MERGE_INTERVAL) {
      this.mergeTimer = 0;
      this.merge();
    }
    this.writeInstances();
  }

  // Pulls the drop to the player when close and there is room for it; true while it is being pulled.
  attract(d, dt) {
    const dist = d.pos.distanceTo(target);
    if (d.age < d.pickupDelay || dist > MAGNET_RADIUS) return false;
    if (this.game.inventory.room(d.item) <= 0) return false;
    if (dist < PICKUP_RADIUS) {
      this.pickUp(d);
      return true;
    }
    d.pos.lerp(target, Math.min(1, (MAGNET_SPEED * dt) / dist));
    d.vel.set(0, 0, 0);
    d.onGround = false;
    return true;
  }

  pickUp(d) {
    const leftover = this.game.inventory.add(d.item, d.count, d.durability);
    const picked = d.count - leftover;
    if (picked > 0) {
      this.game.events.emit('item:picked', { item: d.item, count: picked });
    }
    if (leftover > 0) d.count = leftover;
    else this.remove(d);
  }

  simulate(d, dt) {
    const world = this.game.world;
    const medium = world.getId(d.pos.x, d.pos.y + BODY_HEIGHT / 2, d.pos.z);
    if (medium === BLOCK.LAVA) {
      this.game.fx?.puff(d.pos, 0x3a3532);
      this.remove(d);
      return;
    }
    const v = d.vel;
    if (medium === BLOCK.WATER) {
      v.y += WATER_RISE * dt;
      v.multiplyScalar(Math.exp(-WATER_DRAG * dt));
    } else {
      v.y = Math.max(v.y - GRAVITY * dt, -TERMINAL_SPEED);
      const drag = Math.exp(-(d.onGround ? GROUND_FRICTION : AIR_DRAG) * dt);
      v.x *= drag;
      v.z *= drag;
    }
    const hit = moveBody(world, d.pos, HALF_WIDTH, BODY_HEIGHT, v.x * dt, v.y * dt, v.z * dt);
    if (hit.hitX) v.x = 0;
    if (hit.hitZ) v.z = 0;
    if (hit.hitY) v.y = 0;
    d.onGround = hit.landed;
  }

  // Stacks of the same item lying close together become one (tools never merge).
  merge() {
    const list = this.list;
    for (let i = list.length - 1; i > 0; i--) {
      const a = list[i];
      if (a.durability !== undefined) continue;
      for (let j = i - 1; j >= 0; j--) {
        const b = list[j];
        if (b.item !== a.item || b.durability !== undefined) continue;
        if (a.count + b.count > stackSize(a.item) || a.pos.distanceToSquared(b.pos) > MERGE_RADIUS ** 2) continue;
        b.count += a.count;
        b.age = Math.min(a.age, b.age);
        this.remove(a);
        break;
      }
    }
  }

  writeInstances() {
    const { cubes, cards, layers, texScale, cells } = this.meshes;
    let nc = 0;
    let nk = 0;
    for (const d of this.list) {
      const settled = d.onGround ? (Math.sin(d.age * BOB_RATE + d.phase) + 1) * BOB_HEIGHT + HOVER : 0;
      const size = d.cube ? CUBE_SIZE : CARD_SIZE;
      place.set(d.pos.x, d.pos.y + settled + size / 2, d.pos.z);
      rotation.setFromAxisAngle(UP, d.phase + d.age * SPIN_RATE);
      matrix.compose(place, rotation, scale.setScalar(size));
      if (d.cube) {
        cubes.setMatrixAt(nc, matrix);
        if (this.dirty) this.writeCube(d.item, nc, layers, texScale);
        nc++;
      } else {
        cards.setMatrixAt(nk, matrix);
        if (this.dirty) cells.setXY(nk, d.cell[0], d.cell[1]);
        nk++;
      }
    }
    cubes.count = nc;
    cards.count = nk;
    cubes.instanceMatrix.needsUpdate = true;
    cards.instanceMatrix.needsUpdate = true;
    if (this.dirty) {
      layers.needsUpdate = true;
      texScale.needsUpdate = true;
      cells.needsUpdate = true;
      this.dirty = false;
    }
  }

  writeCube(id, i, layers, texScale) {
    const block = BLOCKS[id];
    layers.setXYZ(i, layerOf(id, 'top'), layerOf(id, 'bottom'), layerOf(id, 'side'));
    texScale.setXY(i, block.texScale, block.sideTexScale ?? block.texScale);
  }
}
