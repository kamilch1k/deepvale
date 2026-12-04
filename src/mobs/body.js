// Ground-mob physics and steering: fixed-step movement against voxels with the player's swept-box
// mover, hops up one-block ledges, floats in water, and turns aside from walls and deep drops.
import * as THREE from 'three';
import { BLOCKS, BLOCK } from '../blocks/registry.js';
import { moveBody } from '../player/shapes.js';

const FIXED_DT = 1 / 60;
const MAX_STEPS = 4;
const GRAVITY = 28;
const TERMINAL_SPEED = 50;
// Slabs and stairs are climbed by the mover; full blocks need a hop.
const STEP_UP = 0.55;
const HOP_SPEED = Math.sqrt(2 * GRAVITY * 1.25);
const GROUND_ACCEL = 10;
const AIR_ACCEL = 1.5;
const WATER_ACCEL = 3;
const SWIM_FACTOR = 0.45;
const FLOAT_SPEED = 1.6;
const WATER_DRAG = 2.5;
// Fraction of the body that floats below the surface.
const FLOAT_DEPTH = 0.55;
const TURN_RATE = 6;
const MAX_DROP = 3;
const PROBE_AHEAD = 0.6;
// Detour headings tried in turn when the way ahead is shut, in radians off the wished heading.
const DETOURS = [Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4];
const DETOUR_HOLD = 1.2;
const WANDER_TURN = 1.4;

const approach = (rate, dt) => 1 - Math.exp(-rate * dt);
const scratch = new THREE.Vector3();

function liquidId(world, x, y, z) {
  const id = world.getId(x, y, z);
  return BLOCKS[id].shape === 'liquid' ? id : 0;
}

export class Body {
  constructor(world, position, { radius, height }) {
    this.world = world;
    this.radius = radius;
    this.height = height;
    this.position = position;
    this.prev = position.clone();
    this.velocity = new THREE.Vector3();
    this.wish = new THREE.Vector3();
    this.speed = 0;
    this.yaw = 0;
    this.onGround = false;
    this.inWater = false;
    this.inLava = false;
    this.blocked = false;
    this.fallStart = position.y;
    this.fallen = 0;
    this.accumulator = 0;
    this.detourSide = 1;
    this.detourTimer = 0;
  }

  /** Wish to move along the horizontal unit vector `dir` (or stand when null) at `speed` m/s. */
  move(dir, speed) {
    if (dir) this.wish.set(dir.x, 0, dir.z).normalize();
    else this.wish.set(0, 0, 0);
    this.speed = dir ? speed : 0;
  }

  /** Turns the facing toward a heading (radians, 0 = +z) at a steady rate. */
  face(yaw, dt, rate = TURN_RATE) {
    let d = yaw - this.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yaw += d * approach(rate, dt);
  }

  update(dt) {
    if (!this.world.isLoaded(this.position.x, this.position.z)) return;
    this.accumulator = Math.min(this.accumulator + dt, FIXED_DT * MAX_STEPS);
    while (this.accumulator >= FIXED_DT) {
      this.prev.copy(this.position);
      this.step(FIXED_DT);
      this.accumulator -= FIXED_DT;
    }
    this.detourTimer -= dt;
  }

  /** Where to draw the body this frame: between the last two physics steps. */
  drawPosition(out) {
    return out.lerpVectors(this.prev, this.position, this.accumulator / FIXED_DT);
  }

  step(dt) {
    const v = this.velocity;
    const p = this.position;
    const swim = this.inWater ? SWIM_FACTOR : 1;
    let rate = this.onGround ? GROUND_ACCEL : AIR_ACCEL;
    if (this.inWater) rate = WATER_ACCEL;
    const k = approach(rate, dt);
    v.x += (this.wish.x * this.speed * swim - v.x) * k;
    v.z += (this.wish.z * this.speed * swim - v.z) * k;
    if (this.inWater) {
      const surface = this.waterSurface();
      const target = p.y + this.height * FLOAT_DEPTH < surface ? FLOAT_SPEED : -FLOAT_SPEED / 2;
      v.y += (target - v.y) * approach(WATER_DRAG, dt);
    } else {
      v.y = Math.max(v.y - GRAVITY * dt, -TERMINAL_SPEED);
    }

    const res = moveBody(this.world, p, this.radius, this.height, v.x * dt, v.y * dt, v.z * dt, {
      stepUp: this.onGround ? STEP_UP : 0,
    });
    const wanted = this.speed > 0;
    this.blocked = wanted && (res.hitX || res.hitZ);
    if (res.hitX) v.x = 0;
    if (res.hitZ) v.z = 0;
    if (res.hitY) v.y = 0;
    this.onGround = res.landed;
    this.updateMedium();

    this.fallen = 0;
    if (this.onGround || this.inWater) {
      if (this.onGround && !this.inWater) this.fallen = this.fallStart - p.y;
      this.fallStart = p.y;
    } else {
      this.fallStart = Math.max(this.fallStart, p.y);
    }
    if (this.blocked && (this.onGround || this.inWater) && this.ledgeAhead()) v.y = HOP_SPEED;
  }

  updateMedium() {
    const p = this.position;
    const mid = liquidId(this.world, p.x, p.y + this.height * 0.4, p.z);
    const feet = mid || liquidId(this.world, p.x, p.y + 0.1, p.z);
    this.inWater = mid !== 0;
    this.inLava = feet === BLOCK.LAVA;
  }

  waterSurface() {
    const p = this.position;
    let y = Math.floor(p.y + this.height * 0.4);
    while (liquidId(this.world, p.x, y + 1, p.z)) y++;
    return y + 1;
  }

  // A one-block step in the wished direction with room above it for the whole body.
  ledgeAhead() {
    const p = this.position;
    const x = p.x + this.wish.x * (this.radius + PROBE_AHEAD);
    const z = p.z + this.wish.z * (this.radius + PROBE_AHEAD);
    const y = Math.floor(p.y + 0.01);
    if (!this.world.isSolid(x, y, z)) return false;
    for (let h = 1; h <= Math.ceil(this.height) + 1; h++) {
      if (this.world.isSolid(x, y + h, z)) return false;
    }
    return !this.world.isSolid(p.x, y + Math.ceil(this.height) + 1, p.z);
  }

  /** True when walking along `dir` leads into a drop deeper than MAX_DROP blocks or into lava. */
  dropAhead(dir) {
    const p = this.position;
    const x = p.x + dir.x * (this.radius + PROBE_AHEAD);
    const z = p.z + dir.z * (this.radius + PROBE_AHEAD);
    const y = Math.floor(p.y + 0.01);
    if (this.world.isSolid(x, y, z)) return false;
    for (let d = 1; d <= MAX_DROP; d++) {
      const id = this.world.getId(x, y - d, z);
      if (id === BLOCK.LAVA) return true;
      if (BLOCKS[id].solid || id === BLOCK.WATER) return false;
    }
    return true;
  }

  // A full wall (not a hop-able ledge) stands in the way.
  wallAhead(dir) {
    const p = this.position;
    const x = p.x + dir.x * (this.radius + PROBE_AHEAD);
    const z = p.z + dir.z * (this.radius + PROBE_AHEAD);
    const y = Math.floor(p.y + 0.01);
    return this.world.isSolid(x, y + 1, z) || (this.world.isSolid(x, y, z) && this.world.isSolid(x, y + 2, z));
  }

  /**
   * Steers the wished heading `dir` (mutated) around walls and drops: keeps it when clear, else
   * swings left or right by growing angles, holding the chosen side for a moment so it does not
   * dither. Returns false when every heading is shut.
   */
  steer(dir) {
    const open = (d) => !this.wallAhead(d) && !this.dropAhead(d);
    if (open(dir)) return true;
    if (this.detourTimer <= 0) {
      this.detourSide = Math.random() < 0.5 ? -1 : 1;
      this.detourTimer = DETOUR_HOLD;
    }
    for (const angle of DETOURS) {
      for (const side of [this.detourSide, -this.detourSide]) {
        scratch.copy(dir).applyAxisAngle(THREE.Object3D.DEFAULT_UP, angle * side);
        if (open(scratch)) {
          this.detourSide = side;
          dir.copy(scratch);
          return true;
        }
      }
    }
    return false;
  }

  /** Unit heading toward a point (y ignored). */
  seek(target, out) {
    return out.set(target.x - this.position.x, 0, target.z - this.position.z).normalize();
  }

  /** Unit heading away from a point (y ignored). */
  flee(from, out) {
    return out.set(this.position.x - from.x, 0, this.position.z - from.z).normalize();
  }

  /** A slowly drifting random heading kept in `state.heading` (radians). */
  wander(state, dt, out) {
    state.heading = (state.heading ?? Math.random() * Math.PI * 2) + (Math.random() - 0.5) * WANDER_TURN * dt * 2;
    return out.set(Math.sin(state.heading), 0, Math.cos(state.heading));
  }

  knock(push) {
    this.velocity.add(push);
    this.onGround = false;
  }
}
