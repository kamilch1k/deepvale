// Where and when ground mobs appear: the undead on the surface at night in darkness and in dark caves
// at any hour, crawlers in deep dark caves, deer herds by day on meadow grass. Never closer than
// MIN_RANGE, never where the player is looking, and only up to the caps.
import * as THREE from 'three';
import { BLOCKS, BLOCK } from '../blocks/registry.js';
import { HEIGHT } from '../world/constants.js';
import { BIOME } from '../world/generator.js';
import { bodyBlocked } from '../player/shapes.js';
import { lightAt, sightClear } from './senses.js';

const INTERVAL = 0.5;
const DEER_EVERY = 4;
const HOSTILE_CAP = 10;
const DEER_CAP = 6;
const MIN_RANGE = 18;
const MAX_RANGE = 56;
// Light at or below this counts as dark (0..15).
const DARK = 7;
const SURFACE_SHARE = 0.6;
const CAVE_FLOOR = 4;
const CAVE_ROOF_MARGIN = 6;
const CAVE_SCAN = 16;
const CRAWLER_BELOW = 40;
const CRAWLER_SHARE = 0.55;
const HERD = [2, 3];
const HERD_SPREAD = 4;
const HERD_TRIES = 8;

const frustum = new THREE.Frustum();
const viewProj = new THREE.Matrix4();
const feet = new THREE.Vector3();
const head = new THREE.Vector3();
const light = { sky: 0, block: 0 };

export class Spawner {
  constructor(game, mobs) {
    this.game = game;
    this.mobs = mobs;
    this.timer = 0;
    this.ticks = 0;
  }

  update(dt) {
    this.timer -= dt;
    if (this.timer > 0 || this.game.player.dead) return;
    this.timer = INTERVAL;
    this.ticks++;
    const camera = this.game.camera;
    viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(viewProj);

    let hostile = 0;
    let deer = 0;
    for (const m of this.mobs.list) {
      if (m.dead) continue;
      if (m.hostile && m.kind !== 'dragon') hostile++;
      else if (m.kind === 'deer') deer++;
    }
    if (hostile < HOSTILE_CAP) this.tryHostile();
    if (deer < DEER_CAP - 1 && this.ticks % DEER_EVERY === 0 && !this.game.render.isNight()) this.tryHerd(DEER_CAP - deer);
  }

  // A random loaded column in the ring around the player.
  column() {
    const p = this.game.player.position;
    const angle = Math.random() * Math.PI * 2;
    const r = MIN_RANGE + Math.random() * (MAX_RANGE - MIN_RANGE);
    const x = Math.floor(p.x + Math.cos(angle) * r);
    const z = Math.floor(p.z + Math.sin(angle) * r);
    return this.game.world.isLoaded(x, z) ? { x, z } : null;
  }

  tryHostile() {
    const col = this.column();
    if (!col) return;
    if (this.game.render.isNight() && Math.random() < SURFACE_SHARE) {
      const y = this.surfaceFeet(col.x, col.z);
      if (y !== null && this.dark(col.x, y, col.z, false)) this.place('undead', col.x, y, col.z);
      return;
    }
    const y = this.caveFeet(col.x, col.z);
    if (y === null || !this.dark(col.x, y, col.z, true)) return;
    const kind = y < CRAWLER_BELOW && Math.random() < CRAWLER_SHARE ? 'crawler' : 'undead';
    this.place(kind, col.x, y, col.z);
  }

  tryHerd(room) {
    const col = this.column();
    if (!col || !this.meadow(col.x, col.z)) return;
    const size = Math.min(room, HERD[0] + Math.floor(Math.random() * (HERD[1] - HERD[0] + 1)));
    let placed = 0;
    for (let i = 0; i < HERD_TRIES && placed < size; i++) {
      const x = col.x + Math.round((Math.random() - 0.5) * 2 * HERD_SPREAD);
      const z = col.z + Math.round((Math.random() - 0.5) * 2 * HERD_SPREAD);
      if (!this.meadow(x, z)) continue;
      if (this.place('deer', x, this.game.world.surfaceY(x, z) + 1, z)) placed++;
    }
  }

  meadow(x, z) {
    const world = this.game.world;
    if (!world.isLoaded(x, z)) return false;
    const biome = world.terrain?.column(x, z).biome ?? BIOME.PLAINS;
    return biome === BIOME.PLAINS && world.getId(x, world.surfaceY(x, z), z) === BLOCK.GRASS;
  }

  // Feet height on open ground (not water, leaves or a roof), or null.
  surfaceFeet(x, z) {
    const world = this.game.world;
    const y = world.surfaceY(x, z);
    const floor = BLOCKS[world.getId(x, y, z)];
    if (!floor.solid || floor.sway) return null;
    return world.skyExposed(x, y + 1, z) ? y + 1 : null;
  }

  // Feet height in an enclosed pocket below the surface, scanning down from a random depth, or null.
  caveFeet(x, z) {
    const world = this.game.world;
    const top = world.surfaceY(x, z) - CAVE_ROOF_MARGIN;
    if (top <= CAVE_FLOOR) return null;
    const start = CAVE_FLOOR + Math.floor(Math.random() * (top - CAVE_FLOOR));
    for (let y = start; y > Math.max(CAVE_FLOOR, start - CAVE_SCAN); y--) {
      const floor = BLOCKS[world.getId(x, y - 1, z)];
      if (floor.solid && !world.isSolid(x, y, z) && floor.shape !== 'liquid' && !world.skyExposed(x, y, z)) return y;
    }
    return null;
  }

  dark(x, y, z, underground) {
    lightAt(this.game.world, x, y, z, light);
    return light.block <= DARK && (!underground || light.sky <= DARK);
  }

  // Only spots the player cannot see right now.
  hidden(pos, height) {
    head.set(pos.x, pos.y + height, pos.z);
    if (!frustum.containsPoint(pos) && !frustum.containsPoint(head)) return true;
    return !sightClear(this.game.world, this.game.player.eye(), head);
  }

  place(kind, x, y, z) {
    const world = this.game.world;
    if (y <= 0 || y >= HEIGHT - 2) return null;
    const body = this.mobs.kinds[kind].spec;
    feet.set(x + 0.5, y, z + 0.5);
    if (world.getId(feet.x, y, feet.z) === BLOCK.WATER || bodyBlocked(world, feet, body.radius, body.height)) return null;
    if (!this.hidden(feet, body.height)) return null;
    return this.mobs.spawn(kind, feet);
  }
}
