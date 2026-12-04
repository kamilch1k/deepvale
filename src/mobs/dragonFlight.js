// How the dragon moves: banked flight toward a target point (heading turns at a limited rate, bank follows
// the turn, pitch follows the climb), terrain clearance from world.surfaceY sampled ahead, a slow-speed
// hover that slips sideways onto a landing spot, a four-legged walk on the ground, and a dead fall.
// position is the feet reference point (model y = 0); heading 0 faces +z.
import * as THREE from 'three';

const MAX_TURN = 0.9;
const TURN_GAIN = 1.6;
const TURN_EASE = 2.5;
const SPEED_ACCEL = 7;
// Diving trades height for speed; sharp turns bleed it.
const DIVE_BOOST = 0.45;
const TURN_DRAG = 0.35;
const MAX_CLIMB = 7;
const MAX_SINK = 15;
const CLIMB_GAIN = 0.7;
const VY_ACCEL = 9;
const PITCH_SCALE = 0.75;
const MAX_PITCH = 0.6;
const BANK_GAIN = 0.075;
const MAX_BANK = 0.85;
const ATTITUDE_EASE = 3;
// Terrain clearance: ground sampled under the body and this far ahead along the heading.
const LOOKAHEAD = [0, 10, 22, 36];
// Rising ground it cannot outclimb makes it pull up hard: speed falls with the height still missing.
const CLIFF_SLOW = 20;
const CLIFF_MIN_SPEED = 0.35;
const SAMPLE_INTERVAL = 0.15;
// Below this speed the dragon hovers: its horizontal motion slips toward the target instead of the heading.
const HOVER_SPEED = 8;
const HOVER_RADIUS = 1.5;
// Ground: turning on the spot, walking only roughly facing the goal, the body following the ground.
const GROUND_TURN = 1.1;
const WALK_FACING = 0.6;
const WALK_ACCEL = 5;
const FEET_SPAN = 2.2;
const GROUND_EASE = 8;
const STEP_LIMIT = 2.5;
const FALL_GRAVITY = 22;
const TUMBLE_RATE = 0.7;

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);

export class DragonFlight {
  constructor(world, position, velocity, heading) {
    this.world = world;
    this.position = position;
    this.velocity = velocity;
    this.heading = heading;
    this.speed = 0;
    this.yawRate = 0;
    this.pitch = 0;
    this.bank = 0;
    this.clearTimer = 0;
    this.clearY = -Infinity;
  }

  forward(out = new THREE.Vector3()) {
    return out.set(Math.sin(this.heading), 0, Math.cos(this.heading));
  }

  // Top of the highest block under (x, z): where feet stand.
  groundAt(x, z) {
    return this.world.surfaceY(x, z) + 1;
  }

  // Highest ground under the body and up to `limit` metres ahead of it, refreshed a few times a second.
  terrainAhead(dt, limit) {
    this.clearTimer -= dt;
    if (this.clearTimer > 0) return this.clearY;
    this.clearTimer = SAMPLE_INTERVAL;
    const p = this.position;
    const sx = Math.sin(this.heading);
    const sz = Math.cos(this.heading);
    const ahead = LOOKAHEAD.filter((d) => d <= limit);
    this.clearY = Math.max(...ahead.map((d) => this.groundAt(p.x + sx * d, p.z + sz * d)));
    return this.clearY;
  }

  heightAboveGround() {
    return this.position.y - this.groundAt(this.position.x, this.position.z);
  }

  // Steers toward target at cruise speed (m/s), keeping `clearance` metres over the terrain ahead
  // (null: no look ahead, for the last metres of a landing). `lookLimit` caps how far ahead the ground
  // counts: a dive only minds the ground short of its target, not the hills beyond it.
  fly(target, cruise, dt, clearance, lookLimit = Infinity) {
    const p = this.position;
    const dx = target.x - p.x;
    const dz = target.z - p.z;
    const reach = Math.hypot(dx, dz);
    const turn = reach > HOVER_RADIUS ? wrap(Math.atan2(dx, dz) - this.heading) : 0;
    const wantRate = THREE.MathUtils.clamp(turn * TURN_GAIN, -MAX_TURN, MAX_TURN);
    this.yawRate += (wantRate - this.yawRate) * ease(TURN_EASE, dt);
    this.heading = wrap(this.heading + this.yawRate * dt);

    const v = this.velocity;
    const floor = clearance === null ? -Infinity : this.terrainAhead(dt, lookLimit) + clearance;
    const cliff = THREE.MathUtils.clamp(1 - (floor - p.y) / CLIFF_SLOW, CLIFF_MIN_SPEED, 1);
    const wantSpeed = (cruise + Math.max(0, -v.y) * DIVE_BOOST) * (1 - (TURN_DRAG * Math.abs(turn)) / Math.PI) * cliff;
    this.speed += THREE.MathUtils.clamp(wantSpeed - this.speed, -SPEED_ACCEL * dt, SPEED_ACCEL * dt);

    const wantY = Math.max(target.y, floor);
    const wantVy = THREE.MathUtils.clamp((wantY - p.y) * CLIMB_GAIN, -MAX_SINK, MAX_CLIMB);
    v.y += THREE.MathUtils.clamp(wantVy - v.y, -VY_ACCEL * dt, VY_ACCEL * dt);

    const slip = reach > 1e-3 ? THREE.MathUtils.clamp(1 - this.speed / HOVER_SPEED, 0, 1) : 0;
    const fx = Math.sin(this.heading) * (1 - slip) + (dx / (reach || 1)) * slip;
    const fz = Math.cos(this.heading) * (1 - slip) + (dz / (reach || 1)) * slip;
    // Hovering, never overshoot the spot.
    const horizontal = slip > 0 ? Math.min(this.speed, reach / Math.max(dt, 1e-3)) : this.speed;
    v.x = fx * horizontal;
    v.z = fz * horizontal;
    p.addScaledVector(v, dt);
    this.keepAboveGround();
    this.settleAttitude(dt, Math.atan2(v.y, Math.max(this.speed, 1)) * PITCH_SCALE, this.yawRate * this.speed * BANK_GAIN);
    return reach;
  }

  keepAboveGround() {
    const ground = this.groundAt(this.position.x, this.position.z);
    if (this.position.y >= ground) return;
    this.position.y = ground;
    this.velocity.y = Math.max(0, this.velocity.y);
  }

  settleAttitude(dt, pitch, bank) {
    const k = ease(ATTITUDE_EASE, dt);
    this.pitch += (THREE.MathUtils.clamp(pitch, -MAX_PITCH, MAX_PITCH) - this.pitch) * k;
    this.bank += (THREE.MathUtils.clamp(bank, -MAX_BANK, MAX_BANK) - this.bank) * k;
  }

  // On the ground: turn toward the goal, walk when roughly facing it (speed 0 only turns). Returns the
  // walking speed actually reached, for the leg cycle.
  walk(goal, speed, dt) {
    const p = this.position;
    const turn = wrap(Math.atan2(goal.x - p.x, goal.z - p.z) - this.heading);
    const step = THREE.MathUtils.clamp(turn, -GROUND_TURN * dt, GROUND_TURN * dt);
    this.yawRate = step / Math.max(dt, 1e-3);
    this.heading = wrap(this.heading + step);
    const want = Math.abs(turn) < WALK_FACING ? speed : 0;
    this.speed += THREE.MathUtils.clamp(want - this.speed, -WALK_ACCEL * dt, WALK_ACCEL * dt);
    const fwd = this.forward();
    const next = p.clone().addScaledVector(fwd, this.speed * dt);
    const ground = this.footGround(next, fwd);
    if (Math.abs(ground - p.y) > STEP_LIMIT) {
      this.speed = 0;
    } else {
      p.x = next.x;
      p.z = next.z;
    }
    this.velocity.set(fwd.x * this.speed, 0, fwd.z * this.speed);
    this.stand(dt);
    return this.speed;
  }

  // Body height follows the highest ground under its front and rear feet.
  footGround(at, fwd) {
    const front = this.groundAt(at.x + fwd.x * FEET_SPAN, at.z + fwd.z * FEET_SPAN);
    const rear = this.groundAt(at.x - fwd.x * FEET_SPAN, at.z - fwd.z * FEET_SPAN);
    return Math.max(front, rear, this.groundAt(at.x, at.z));
  }

  stand(dt) {
    const ground = this.footGround(this.position, this.forward());
    this.position.y += (ground - this.position.y) * ease(GROUND_EASE, dt);
    this.settleAttitude(dt, 0, 0);
    this.yawRate = 0;
  }

  // Lifeless: keeps its drift, falls and rolls over. Returns true once it lies on the ground.
  fall(dt) {
    const v = this.velocity;
    v.y -= FALL_GRAVITY * dt;
    this.position.addScaledVector(v, dt);
    this.bank += TUMBLE_RATE * dt * Math.sign(this.bank || 1);
    this.pitch += (-MAX_PITCH - this.pitch) * ease(1, dt);
    const ground = this.groundAt(this.position.x, this.position.z);
    if (this.position.y > ground) return false;
    this.position.y = ground;
    v.set(0, 0, 0);
    this.speed = 0;
    return true;
  }
}
