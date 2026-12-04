// game.fx: block debris, dust puffs, fire and smoke (dragon breath, fireballs), sparks and torch embers.
// Each kind is one pooled draw: debris an InstancedMesh of textured cubes, the rest two sprite layers
// (alpha-blended lit smoke and dust, additive self-lit fire and sparks).
import * as THREE from 'three';
import { Debris } from './debris.js';
import { SpriteLayer, sprite } from './sprites.js';
import { TILE } from './spriteAtlas.js';
import { createLayerMaterial } from './layerMaterial.js';
import { localLightFor } from './localLight.js';
import { BlockColors } from './blockColors.js';
import { BLOCKS } from '../blocks/registry.js';

const MAX_SMOKE = 900;
const MAX_GLOW = 1400;
const DEBRIS_COUNT = 14;
const DEBRIS_SIZE = [0.05, 0.12];
const DEBRIS_SPEED = 3.2;
const DEBRIS_LIFT = 3;
// Plants, ivy and torches are thin: a few small shreds from their lower part, not a burst of chunks.
const THIN_SHAPES = new Set(['cross', 'vine', 'torch']);
const THIN_COUNT = 4;
const THIN_TOP = 0.5;
const CHIP_COUNT = 3;
const CHIP_SIZE = [0.025, 0.06];
const CHIP_SPEED = 2.6;
const DUST = new THREE.Color(0xa89a86);
const SMOKE_GREY = new THREE.Color(0.32, 0.3, 0.29);
// Fire is HDR (it blooms): white-yellow core cooling to deep red.
const FLAME_HOT = [5.5, 3.2, 1.2];
const FLAME_COOL = [1.4, 0.28, 0.04];
const FIRE_SPEED = 14;
const FIRE_SPREAD = 0.22;
const FIRE_FLAMES = 5;
const FIRE_SMOKE = 2;
const SPARK_COLOR = [6, 3.6, 1.4];
const SPARK_COOL = [1.6, 0.4, 0.08];
const EMBER_INTERVAL = 0.35;
const EMBER_CHANCE = 0.3;
const EMBER_RANGE = 10;
// Flame tip above a torch cell: floor torch, and wall torch leaning out of side 1..4.
const TORCH_TIP = 0.74;
const WALL_TIP = 0.95;
const WALL_LEAN = 0.2;
const WALL_SIDES = [null, [-1, 0], [1, 0], [0, -1], [0, 1]];

const rand = (a, b) => a + Math.random() * (b - a);
const tmp = new THREE.Vector3();
const puffColor = new THREE.Color();

export class Particles {
  constructor(game) {
    this.game = game;
    const scene = game.scene ?? game.render.scene;
    this.light = localLightFor(game);
    this.colors = new BlockColors(game.textures);
    this.debrisLayer = new Debris(game, createLayerMaterial(game.textures, this.light));
    this.smoke = new SpriteLayer(scene, game.render.uniforms, this.light, { max: MAX_SMOKE, glow: false });
    this.glow = new SpriteLayer(scene, game.render.uniforms, this.light, { max: MAX_GLOW, glow: true });
    this.emberTimer = 0;
  }

  // A broken block at cell (x, y, z): a burst of its own material plus a little dust of its colour.
  debris(x, y, z, blockId, count = DEBRIS_COUNT) {
    const thin = THIN_SHAPES.has(BLOCKS[blockId]?.shape);
    const [small, big] = thin ? CHIP_SIZE : DEBRIS_SIZE;
    for (let i = 0; i < (thin ? Math.min(count, THIN_COUNT) : count); i++) {
      const ox = rand(0.15, 0.85);
      const oy = rand(0.15, thin ? THIN_TOP : 0.85);
      const oz = rand(0.15, 0.85);
      this.debrisLayer.spawn(x + ox, y + oy, z + oz,
        (ox - 0.5) * DEBRIS_SPEED + rand(-0.5, 0.5), rand(0.3, 1) * DEBRIS_LIFT, (oz - 0.5) * DEBRIS_SPEED + rand(-0.5, 0.5),
        rand(small, big), blockId);
    }
    this.puff(tmp.set(x + 0.5, y + 0.5, z + 0.5), this.colors.of(blockId), 1.2);
  }

  // A tool stroke: a few chips knocked out of the face (face = {nx, ny, nz}).
  chips(point, face, blockId) {
    for (let i = 0; i < CHIP_COUNT; i++) {
      this.debrisLayer.spawn(point.x + face.nx * 0.04, point.y + face.ny * 0.04, point.z + face.nz * 0.04,
        face.nx * CHIP_SPEED + rand(-1, 1), face.ny * CHIP_SPEED + rand(0.5, 2), face.nz * CHIP_SPEED + rand(-1, 1),
        rand(CHIP_SIZE[0], CHIP_SIZE[1]), blockId);
    }
    this.puff(point, this.colors.of(blockId), 0.35);
  }

  // A soft dust cloud (melee hits, landings, crumbs). color: THREE.Color or hex; scale ~1.
  puff(pos, color = DUST, scale = 1) {
    const c = puffColor.set(color);
    const sky = this.skyAt(pos);
    const n = Math.max(2, Math.round(6 * scale));
    for (let i = 0; i < n; i++) {
      const s = sprite();
      s.x = pos.x + rand(-0.15, 0.15) * scale;
      s.y = pos.y + rand(-0.1, 0.15) * scale;
      s.z = pos.z + rand(-0.15, 0.15) * scale;
      s.vx = rand(-0.8, 0.8) * scale;
      s.vy = rand(0.1, 0.7) * scale;
      s.vz = rand(-0.8, 0.8) * scale;
      s.size0 = 0.18 * scale;
      s.size1 = 0.6 * scale;
      s.life = rand(0.6, 1.1);
      s.drag = 3;
      s.gravity = -0.15;
      s.r0 = s.r1 = c.r;
      s.g0 = s.g1 = c.g;
      s.b0 = s.b1 = c.b;
      s.alpha = 0.55;
      s.rot = rand(0, 6.28);
      s.spin = rand(-1, 1);
      s.tile = TILE.smoke;
      s.sky = sky;
      s.wind = 1;
      this.smoke.spawn(s);
    }
  }

  // One step of a fire stream from `pos` along `dir` (unit vector): call every frame while breathing.
  fire(pos, dir, intensity = 1) {
    const sky = this.skyAt(pos);
    for (let i = 0; i < FIRE_FLAMES * intensity; i++) {
      const s = sprite();
      const speed = FIRE_SPEED * rand(0.7, 1.1);
      s.x = pos.x;
      s.y = pos.y;
      s.z = pos.z;
      s.vx = (dir.x + rand(-FIRE_SPREAD, FIRE_SPREAD)) * speed;
      s.vy = (dir.y + rand(-FIRE_SPREAD, FIRE_SPREAD)) * speed;
      s.vz = (dir.z + rand(-FIRE_SPREAD, FIRE_SPREAD)) * speed;
      s.size0 = rand(0.25, 0.45);
      s.size1 = rand(1.6, 2.6);
      s.life = rand(0.45, 0.8);
      s.drag = 2.2;
      s.gravity = -4;
      [s.r0, s.g0, s.b0] = FLAME_HOT;
      [s.r1, s.g1, s.b1] = FLAME_COOL;
      s.tile = TILE.flame;
      s.rot = rand(-0.4, 0.4);
      this.glow.spawn(s);
    }
    for (let i = 0; i < FIRE_SMOKE * intensity; i++) {
      this.smokeAt(tmp.copy(pos).addScaledVector(dir, rand(2, 6)), sky, 1.6);
    }
    if (Math.random() < 0.5 * intensity) this.embers(pos, 1);
  }

  // A burst of fire, smoke and sparks (a fireball landing).
  explosion(pos, radius = 2) {
    for (let i = 0; i < 18; i++) {
      tmp.set(rand(-1, 1), rand(-0.2, 1), rand(-1, 1)).normalize();
      this.fire(pos, tmp, 0.4 * radius / 2);
    }
    this.sparks(pos, 16);
    const sky = this.skyAt(pos);
    for (let i = 0; i < 10; i++) this.smokeAt(pos, sky, radius);
  }

  // Dark billowing smoke rising from `pos`.
  smokeAt(pos, sky, scale = 1) {
    const s = sprite();
    s.x = pos.x + rand(-0.3, 0.3) * scale;
    s.y = pos.y + rand(-0.2, 0.3) * scale;
    s.z = pos.z + rand(-0.3, 0.3) * scale;
    s.vx = rand(-0.4, 0.4);
    s.vy = rand(0.6, 1.4);
    s.vz = rand(-0.4, 0.4);
    s.size0 = 0.4 * scale;
    s.size1 = 2.2 * scale;
    s.life = rand(1.6, 2.8);
    s.drag = 0.8;
    s.gravity = -0.3;
    s.r0 = s.r1 = SMOKE_GREY.r;
    s.g0 = s.g1 = SMOKE_GREY.g;
    s.b0 = s.b1 = SMOKE_GREY.b;
    s.alpha = 0.45;
    s.rot = rand(0, 6.28);
    s.spin = rand(-0.5, 0.5);
    s.tile = TILE.smoke;
    s.sky = sky;
    s.wind = 1;
    this.smoke.spawn(s);
  }

  // Bright streaks flying out and falling (metal on stone, fire bursts).
  sparks(pos, count = 10) {
    for (let i = 0; i < count; i++) {
      const s = sprite();
      s.x = pos.x;
      s.y = pos.y;
      s.z = pos.z;
      s.vx = rand(-4, 4);
      s.vy = rand(1, 5);
      s.vz = rand(-4, 4);
      s.size0 = 0.03;
      s.size1 = 0.015;
      s.life = rand(0.3, 0.7);
      s.drag = 1.5;
      s.gravity = 12;
      [s.r0, s.g0, s.b0] = SPARK_COLOR;
      [s.r1, s.g1, s.b1] = SPARK_COOL;
      s.tile = TILE.spark;
      s.stretch = 0.06;
      this.glow.spawn(s);
    }
  }

  // Slow glowing motes drifting up from a flame.
  embers(pos, count = 2) {
    for (let i = 0; i < count; i++) {
      const s = sprite();
      s.x = pos.x + rand(-0.05, 0.05);
      s.y = pos.y;
      s.z = pos.z + rand(-0.05, 0.05);
      s.vx = rand(-0.2, 0.2);
      s.vy = rand(0.4, 1.0);
      s.vz = rand(-0.2, 0.2);
      s.size0 = 0.025;
      s.size1 = 0.01;
      s.life = rand(0.8, 1.6);
      s.drag = 1;
      s.gravity = -0.2;
      [s.r0, s.g0, s.b0] = SPARK_COLOR;
      [s.r1, s.g1, s.b1] = SPARK_COOL;
      s.tile = TILE.spark;
      s.wind = 1;
      this.glow.spawn(s);
    }
  }

  // 1 in the open, 0 under cover: decides whether smoke is lit by the sky or by block light.
  skyAt(pos) {
    return this.game.world.skyExposed(Math.floor(pos.x), Math.floor(pos.y), Math.floor(pos.z)) ? 1 : 0;
  }

  // Now and then a spark lifts off a torch flame near the player.
  torchEmbers(dt) {
    this.emberTimer -= dt;
    if (this.emberTimer > 0) return;
    this.emberTimer = EMBER_INTERVAL;
    const t = this.light.torches;
    const eye = (this.game.camera ?? this.game.render.camera).position;
    for (let i = 0; i < this.light.torchCount; i++) {
      if (Math.random() > EMBER_CHANCE) continue;
      const k = i * 4;
      const wall = WALL_SIDES[t[k + 3]];
      tmp.set(t[k] + 0.5, t[k + 1] + (wall ? WALL_TIP : TORCH_TIP), t[k + 2] + 0.5);
      if (wall) {
        tmp.x += wall[0] * WALL_LEAN;
        tmp.z += wall[1] * WALL_LEAN;
      }
      if (tmp.distanceToSquared(eye) < EMBER_RANGE * EMBER_RANGE) this.embers(tmp, 1);
    }
  }

  update(dt) {
    this.light.update(dt);
    this.torchEmbers(dt);
    const wind = this.game.render.uniforms.uWind.value;
    this.debrisLayer.update(dt);
    this.smoke.update(dt, wind);
    this.glow.update(dt, wind);
  }
}
