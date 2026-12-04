// What every ground mob shares: the contract fields, a physics body, hurt and death, hazards
// (falls, lava), and a look that follows the local light so mobs do not glow in dark caves.
import * as THREE from 'three';
import { Body } from './body.js';
import { loadModel, instantiate } from './models.js';
import { lightAt, sightClear } from './senses.js';
import { MAX_LIGHT } from '../world/constants.js';

const KNOCKBACK = 5.5;
const KNOCK_LIFT = 4;
const FLASH_TIME = 0.3;
const FLASH_RED = new THREE.Color(0.9, 0.08, 0.05);
const FLASH_GLOW = 0.35;
const LIGHT_INTERVAL = 0.4;
const LIGHT_RATE = 3;
// A mob in a pitch-dark cave keeps this much of its colour; torches add a warm glow.
const SHADE_FLOOR = 0.1;
// Skin reads as dry, dead hide rather than wet plastic: model materials are no glossier than this.
const MIN_ROUGHNESS = 0.65;
const TORCH_COLOR = new THREE.Color(1, 0.6, 0.3);
const TORCH_GLOW = 0.45;
const FALL_SAFE = 3.5;
const LAVA_DAMAGE = 4;
const LAVA_INTERVAL = 0.5;
const TIP_TIME = 0.55;
const CORPSE_TIME = 2.5;
const SINK_SPEED = 0.35;
const SINK_TIME = 2;
const DUST_COLOR = 0x6b5f52;
const EYE_FRACTION = 0.85;

const tmpColor = new THREE.Color();

/** A random value in [lo, hi). */
export const between = ([lo, hi]) => lo + Math.random() * (hi - lo);

export class Mob {
  constructor(game, kind, position, spec) {
    this.game = game;
    this.kind = kind;
    this.hostile = spec.hostile;
    this.radius = spec.radius;
    this.height = spec.height;
    this.maxHealth = spec.health;
    this.health = spec.health;
    this.position = position.clone();
    this.body = new Body(game.world, this.position, spec);
    this.body.yaw = Math.random() * Math.PI * 2;
    this.velocity = this.body.velocity;
    this.dead = false;
    this.remove = false;
    this.object3d = new THREE.Group();
    this.object3d.name = kind;
    // Yaw last, so the death tip turns about the mob's own axes.
    this.object3d.rotation.order = 'YXZ';
    this.animator = null;
    this.looks = [];
    this.flash = 0;
    this.deathTime = 0;
    this.sink = 0;
    this.tipAxis = spec.tipAxis ?? 'z';
    this.lavaTimer = 0;
    this.light = { sky: MAX_LIGHT, block: 0 };
    this.lightTimer = Math.random() * LIGHT_INTERVAL;
    this.shade = 1;
    this.glow = 0;
    this.eyeOut = new THREE.Vector3();
  }

  /** Loads a skinned GLTF model (see models.js) and attaches a copy of it. */
  useModel(spec, clipNames) {
    loadModel(spec)
      .then((template) => {
        if (!this.remove) this.attach(instantiate(template, clipNames));
      })
      .catch((error) => console.error(`${this.kind} model failed to load`, error));
  }

  /** Adds the model once it is loaded: {model, materials, animator}. */
  attach({ model, materials, animator }) {
    this.object3d.add(model);
    this.animator = animator;
    this.looks = materials.map((m) => {
      m.roughness = Math.max(m.roughness, MIN_ROUGHNESS);
      if (m.map) {
        m.emissiveMap = m.map;
        m.needsUpdate = true;
      }
      return { material: m, base: m.color.clone() };
    });
    this.placeObject();
  }

  player() {
    return this.game.player;
  }

  eye(out = this.eyeOut) {
    return out.set(this.position.x, this.position.y + this.height * EYE_FRACTION, this.position.z);
  }

  distanceTo(p) {
    return Math.hypot(p.x - this.position.x, p.z - this.position.z);
  }

  canSee(point) {
    return sightClear(this.game.world, this.eye(), point);
  }

  /** Walks along a horizontal heading (or stands when null), turning to face it. */
  go(dir, speed, dt) {
    this.body.move(dir, speed);
    if (dir) this.body.face(Math.atan2(dir.x, dir.z), dt);
  }

  faceToward(point, dt) {
    this.body.face(Math.atan2(point.x - this.position.x, point.z - this.position.z), dt);
  }

  sound(name, opts = {}) {
    this.game.audio?.play(name, { pos: this.position, ...opts });
  }

  /** Contract: takes damage, pushed away from `fromPos`. Returns the damage taken. */
  hurt(amount, fromPos) {
    if (this.dead || amount <= 0) return 0;
    this.health = Math.max(0, this.health - amount);
    this.flash = FLASH_TIME;
    if (fromPos) {
      const away = new THREE.Vector3(this.position.x - fromPos.x, 0, this.position.z - fromPos.z);
      if (away.lengthSq() < 1e-6) away.set(Math.random() - 0.5, 0, Math.random() - 0.5);
      away.normalize().multiplyScalar(KNOCKBACK);
      away.y = KNOCK_LIFT;
      this.body.knock(away);
    }
    this.onHurt(amount, fromPos);
    if (this.health === 0) this.die();
    return amount;
  }

  onHurt() {}

  die() {
    this.dead = true;
    this.body.move(null, 0);
    this.animator?.freeze();
  }

  // Damage from the world goes through the manager so deaths drop loot and emit events alike.
  takeHazards(dt) {
    const body = this.body;
    if (body.fallen > FALL_SAFE) this.game.mobs.damage(this, Math.ceil(body.fallen - FALL_SAFE), null);
    this.lavaTimer = body.inLava ? this.lavaTimer + dt : LAVA_INTERVAL;
    if (body.inLava && this.lavaTimer >= LAVA_INTERVAL) {
      this.lavaTimer = 0;
      this.game.fx?.fire(this.eye(), THREE.Object3D.DEFAULT_UP);
      this.game.mobs.damage(this, LAVA_DAMAGE, null);
    }
  }

  /** Behaviour, written by each kind. */
  think() {}

  update(dt) {
    if (!this.dead) this.think(dt);
    this.body.update(dt);
    if (!this.dead) this.takeHazards(dt);
    else this.decay(dt);
    this.animator?.update(dt);
    this.updateLook(dt);
    this.placeObject();
  }

  // Tip over, lie still, then sink into the ground and go.
  decay(dt) {
    this.deathTime += dt;
    const tip = Math.min(1, this.deathTime / TIP_TIME);
    const angle = (Math.PI / 2) * tip * tip;
    this.object3d.rotation[this.tipAxis] = this.tipAxis === 'x' ? -angle : angle;
    this.sink = Math.max(0, this.deathTime - CORPSE_TIME) * SINK_SPEED;
    if (this.deathTime > CORPSE_TIME + SINK_TIME && !this.remove) {
      this.remove = true;
      this.game.fx?.puff(this.position, DUST_COLOR);
    }
  }

  /** Frees this mob's own materials; geometry and textures are shared between mobs. */
  dispose() {
    for (const { material } of this.looks) material.dispose();
  }

  updateLook(dt) {
    this.lightTimer -= dt;
    if (this.lightTimer <= 0) {
      this.lightTimer = LIGHT_INTERVAL;
      lightAt(this.game.world, this.position.x, this.position.y + this.height / 2, this.position.z, this.light);
    }
    const sky = this.light.sky / MAX_LIGHT;
    const torch = (this.light.block / MAX_LIGHT) ** 2;
    const daylight = this.game.render.uniforms.uDaylight.value;
    const k = 1 - Math.exp(-LIGHT_RATE * dt);
    this.shade += (SHADE_FLOOR + (1 - SHADE_FLOOR) * sky - this.shade) * k;
    this.glow += (torch * TORCH_GLOW * (1 - daylight * sky) - this.glow) * k;
    this.flash = Math.max(0, this.flash - dt);
    const red = this.flash / FLASH_TIME;
    for (const { material, base } of this.looks) {
      material.color.copy(base).multiplyScalar(this.shade).lerp(FLASH_RED, red * 0.6);
      material.emissive.copy(TORCH_COLOR).multiplyScalar(this.glow).add(tmpColor.copy(FLASH_RED).multiplyScalar(red * FLASH_GLOW));
    }
  }

  placeObject() {
    const o = this.object3d;
    this.body.drawPosition(o.position);
    o.position.y -= this.sink;
    if (!this.dead) o.rotation.y = this.body.yaw;
  }
}
