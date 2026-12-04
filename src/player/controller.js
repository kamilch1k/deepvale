// First-person player: fixed-step movement against voxels, swimming, flight (creative only),
// survival stats (health, hunger, fall damage) and the camera's bob, sway and FOV kick.
import * as THREE from 'three';
import { BLOCKS, BLOCK } from '../blocks/registry.js';
import { SEA_LEVEL } from '../world/constants.js';
import { moveBody, bodyBlocked } from './shapes.js';

export { collisionBoxes } from './shapes.js';

const FIXED_DT = 1 / 60;
const MAX_STEPS = 5;

const HALF_WIDTH = 0.3;
const BODY_HEIGHT = 1.8;
const EYE = 1.62;
const CROUCH_EYE = 1.32;
const DEAD_EYE = 0.35;
const STEP_HEIGHT = 0.5;
// Liquid is tested at chest height: the body floats with the head above the surface.
const SWIM_PROBE = 0.9;

const GRAVITY = 28;
const TERMINAL_SPEED = 60;
const JUMP_HEIGHT = 1.25;
// The half-step term makes the fixed-step integration reach the intended apex.
const JUMP_SPEED = Math.sqrt(2 * GRAVITY * JUMP_HEIGHT) + (GRAVITY * FIXED_DT) / 2;
const WALK_SPEED = 4.3;
const SPRINT_SPEED = 5.6;
const CROUCH_SPEED = 1.3;
const SWIM_SPEED = 2.2;
const LAVA_SPEED = 1.0;
const SWIM_UP_SPEED = 3.0;
const SWIM_DOWN_SPEED = 2.5;
const SINK_SPEED = 0.8;
const WATER_EXIT_SPEED = 7.5;
const FLY_SPEED = 10;
const FLY_SPRINT_SPEED = 22;
const FLY_VERTICAL_SPEED = 8;
// Exponential approach rates (1/s) toward the wished velocity.
const GROUND_ACCEL = 14;
const AIR_ACCEL = 2.5;
const WATER_ACCEL = 4;
const FLY_ACCEL = 6;

const DOUBLE_TAP_MS = 280;
const MOUSE_RADIANS = 0.0022;
const PITCH_LIMIT = Math.PI / 2 - 0.01;

const MAX_HEALTH = 20;
const MAX_HUNGER = 20;
const FALL_SAFE = 3.5;
const HURT_COOLDOWN = 0.5;
const SPRINT_MIN_HUNGER = 6;
const REGEN_MIN_HUNGER = 17;
const REGEN_INTERVAL = 4;
const REGEN_COST = 1.5;
const STARVE_INTERVAL = 4;
const LAVA_DAMAGE = 4;
const LAVA_INTERVAL = 0.5;
const EXHAUST_PER_HUNGER = 4;
const IDLE_EXHAUST_PER_S = 0.005;
const SPRINT_EXHAUST_PER_M = 0.06;
const JUMP_EXHAUST = 0.05;
const SPRINT_JUMP_EXHAUST = 0.2;
const RESPAWN_DELAY = 3;
const SPAWN_SEARCH_RADIUS = 48;

const STRIDE = 0.8;
const BOB_Y = 0.045;
const BOB_X = 0.03;
const BOB_RATE = 10;
const STRAFE_ROLL = 0.006;
const ROLL_RATE = 8;
const BREATH_RATE = 1.4;
const BREATH_PITCH = 0.0025;
const LAND_DIP_PER_SPEED = 0.012;
const LAND_DIP_MAX = 0.22;
const LAND_RECOVER = 7;
const HURT_TILT = 0.09;
const HURT_RECOVER = 6;
const DEAD_ROLL = 0.6;
const EYE_RATE = 10;
const SPRINT_FOV_KICK = 8;
const FOV_RATE = 6;

const FORWARD_KEYS = ['KeyW', 'ArrowUp'];
const BACK_KEYS = ['KeyS', 'ArrowDown'];
const LEFT_KEYS = ['KeyA', 'ArrowLeft'];
const RIGHT_KEYS = ['KeyD', 'ArrowRight'];
const CROUCH_KEYS = ['ControlLeft', 'KeyC'];
const SPRINT_KEYS = ['ShiftLeft'];
const JUMP_KEYS = ['Space'];
// Loose ground blocks dug with a shovel get their own footstep; the rest fall back to dirt.
const SHOVEL_STEPS = { Sand: 'sand', Gravel: 'gravel', Snow: 'snow', Grass: 'grass' };

const approach = (rate, dt) => 1 - Math.exp(-rate * dt);
const before = new THREE.Vector3();

function stepSound(block) {
  if (block.sway) return 'grass';
  if (block.tool === 'axe') return 'wood';
  if (block.tool === 'shovel') return SHOVEL_STEPS[block.name] ?? 'dirt';
  return 'stone';
}

export class Player {
  constructor(game) {
    this.game = game;
    this.camera = game.render.camera;
    this.camera.rotation.order = 'YXZ';

    this.position = new THREE.Vector3(0.5, SEA_LEVEL + 40, 0.5);
    this.prevPosition = this.position.clone();
    this.velocity = new THREE.Vector3();
    this.yaw = 0;
    this.pitch = 0;
    this.onGround = false;
    this.inWater = false;
    this.inLava = false;
    this.eyeInWater = false;
    this.flying = false;
    this.frozen = false;
    this.crouching = false;
    this.sprinting = false;
    this.spawn = null;

    this.maxHealth = MAX_HEALTH;
    this.health = MAX_HEALTH;
    this.hunger = MAX_HUNGER;
    this.exhaustion = 0;
    this.dead = false;

    this.wish = new THREE.Vector3();
    this.wantJump = false;
    this.wantDown = false;
    this.sprintLatch = false;
    this.lastForwardTap = -Infinity;
    this.blockedSide = false;
    this.fallStartY = this.position.y;
    this.accumulator = 0;
    this.timers = { regen: 0, starve: 0, lava: 0, hurt: 0, dead: 0 };
    this.lastHurt = 0;

    this.view = { eye: EYE, bobPhase: 0, bob: 0, roll: 0, dip: 0, hurt: 0, time: 0, fov: game.settings.get('fov') };
  }

  eye(target = new THREE.Vector3()) {
    return target.set(this.position.x, this.position.y + this.view.eye, this.position.z);
  }

  update(dt) {
    const active = this.controlsActive();
    if (active) this.look();
    if (!this.frozen) {
      this.readControls(active);
      if (this.game.world.isLoaded(this.position.x, this.position.z)) this.simulate(dt);
      // Creative play has no hunger, harm or death.
      if (!this.game.creative) this.survive(dt);
    }
    this.placeCamera(dt);
  }

  controlsActive() {
    return this.game.input.locked && !this.dead && !this.game.ui?.isOpen();
  }

  look() {
    const { mouse } = this.game.input;
    const scale = MOUSE_RADIANS * this.game.settings.get('sensitivity');
    this.yaw -= mouse.dx * scale;
    this.pitch = THREE.MathUtils.clamp(this.pitch - mouse.dy * scale, -PITCH_LIMIT, PITCH_LIMIT);
  }

  readControls(active) {
    const input = this.game.input;
    const held = (keys) => active && keys.some((k) => input.isDown(k));
    const forward = held(FORWARD_KEYS) - held(BACK_KEYS);
    const strafe = held(RIGHT_KEYS) - held(LEFT_KEYS);

    if (active && input.pressed('KeyW')) {
      const now = performance.now();
      if (now - this.lastForwardTap < DOUBLE_TAP_MS) this.sprintLatch = true;
      this.lastForwardTap = now;
    }
    if (active && this.game.creative && input.pressed('KeyF')) {
      this.flying = !this.flying;
      this.velocity.y = 0;
    }

    this.crouching = held(CROUCH_KEYS) && !this.flying;
    const canSprint = forward > 0 && !this.crouching && !this.blockedSide
      && (this.hunger > SPRINT_MIN_HUNGER || this.flying);
    if (!canSprint) this.sprintLatch = false;
    this.sprinting = canSprint && (held(SPRINT_KEYS) || this.sprintLatch);
    this.wantJump = held(JUMP_KEYS);
    this.wantDown = held(CROUCH_KEYS);

    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    this.wish.set(-sin * forward + cos * strafe, 0, -cos * forward - sin * strafe);
    if (this.wish.lengthSq() > 1) this.wish.normalize();
  }

  simulate(dt) {
    this.accumulator = Math.min(this.accumulator + dt, FIXED_DT * MAX_STEPS);
    while (this.accumulator >= FIXED_DT) {
      this.prevPosition.copy(this.position);
      this.step(FIXED_DT);
      this.accumulator -= FIXED_DT;
    }
  }

  speed() {
    if (this.flying) return this.sprinting ? FLY_SPRINT_SPEED : FLY_SPEED;
    if (this.inLava) return LAVA_SPEED;
    if (this.inWater) return SWIM_SPEED;
    if (this.crouching) return CROUCH_SPEED;
    return this.sprinting ? SPRINT_SPEED : WALK_SPEED;
  }

  accelRate() {
    if (this.flying) return FLY_ACCEL;
    if (this.inWater) return WATER_ACCEL;
    return this.onGround ? GROUND_ACCEL : AIR_ACCEL;
  }

  step(dt) {
    const v = this.velocity;
    const k = approach(this.accelRate(), dt);
    const speed = this.dead ? 0 : this.speed();
    v.x += (this.wish.x * speed - v.x) * k;
    v.z += (this.wish.z * speed - v.z) * k;
    this.stepVertical(dt, k);

    before.copy(this.position);
    const res = moveBody(this.game.world, this.position, HALF_WIDTH, BODY_HEIGHT, v.x * dt, v.y * dt, v.z * dt, {
      stepUp: this.onGround && !this.flying ? STEP_HEIGHT : 0,
      edgeSafe: this.crouching && this.onGround,
    });
    if (res.hitX) v.x = 0;
    if (res.hitZ) v.z = 0;
    const impact = -v.y;
    if (res.hitY) v.y = 0;
    this.blockedSide = res.hitX || res.hitZ;

    const wasOnGround = this.onGround;
    this.onGround = res.landed;
    this.updateMedium();
    if (this.onGround && !wasOnGround) this.land(impact);
    // A step-up lifts the body at once; the camera follows through the dip spring.
    else if (this.onGround && wasOnGround && this.position.y > before.y) this.view.dip += this.position.y - before.y;
    if (this.onGround || this.inWater || this.flying) this.fallStartY = this.position.y;
    else this.fallStartY = Math.max(this.fallStartY, this.position.y);

    if (this.sprinting && this.onGround) {
      this.exhaustion += Math.hypot(this.position.x - before.x, this.position.z - before.z) * SPRINT_EXHAUST_PER_M;
    }
  }

  stepVertical(dt, k) {
    const v = this.velocity;
    if (this.flying) {
      v.y += ((this.wantJump - this.wantDown) * FLY_VERTICAL_SPEED - v.y) * k;
    } else if (this.inWater) {
      let target = -SINK_SPEED;
      if (this.wantJump) target = SWIM_UP_SPEED;
      else if (this.wantDown) target = -SWIM_DOWN_SPEED;
      v.y += (target - v.y) * k;
      if (this.wantJump && this.blockedSide) v.y = WATER_EXIT_SPEED;
    } else {
      if (this.onGround && this.wantJump && !this.dead) {
        v.y = JUMP_SPEED;
        this.onGround = false;
        this.exhaustion += this.sprinting ? SPRINT_JUMP_EXHAUST : JUMP_EXHAUST;
      }
      v.y = Math.max(v.y - GRAVITY * dt, -TERMINAL_SPEED);
    }
  }

  liquidAt(y) {
    const id = this.game.world.getId(Math.floor(this.position.x), Math.floor(y), Math.floor(this.position.z));
    return id === BLOCK.WATER || id === BLOCK.LAVA ? id : 0;
  }

  updateMedium() {
    const liquid = this.liquidAt(this.position.y + SWIM_PROBE);
    const feetLiquid = liquid || this.liquidAt(this.position.y + 0.1);
    this.inWater = liquid !== 0;
    this.inLava = feetLiquid === BLOCK.LAVA;
  }

  land(impactSpeed) {
    this.view.dip = Math.min(LAND_DIP_MAX, impactSpeed * LAND_DIP_PER_SPEED);
    const fall = this.fallStartY - this.position.y;
    if (fall > FALL_SAFE && !this.inWater) this.damage(Math.ceil(fall - FALL_SAFE), 'fall');
    this.playStep(0.8);
  }

  survive(dt) {
    const t = this.timers;
    t.hurt -= dt;
    if (this.dead) {
      t.dead += dt;
      if (!this.game.ui && t.dead > RESPAWN_DELAY) this.respawn();
      return;
    }
    if (!this.flying) this.exhaustion += IDLE_EXHAUST_PER_S * dt;
    while (this.exhaustion >= EXHAUST_PER_HUNGER) {
      this.exhaustion -= EXHAUST_PER_HUNGER;
      this.hunger = Math.max(0, this.hunger - 1);
    }
    t.regen = this.hunger > REGEN_MIN_HUNGER && this.health < this.maxHealth ? t.regen + dt : 0;
    if (t.regen >= REGEN_INTERVAL) {
      t.regen = 0;
      this.heal(1);
      this.exhaustion += REGEN_COST;
    }
    t.starve = this.hunger === 0 ? t.starve + dt : 0;
    if (t.starve >= STARVE_INTERVAL) {
      t.starve = 0;
      if (this.health > 1) this.damage(1, 'starvation');
    }
    t.lava = this.inLava ? t.lava + dt : LAVA_INTERVAL;
    if (this.inLava && t.lava >= LAVA_INTERVAL) {
      t.lava = 0;
      this.damage(LAVA_DAMAGE, 'lava');
    }
  }

  damage(amount, source) {
    if (this.dead || amount <= 0 || this.game.creative) return;
    // Inside the cooldown only a harder hit lands, and only its excess.
    let dealt = amount;
    if (this.timers.hurt > 0) {
      if (amount <= this.lastHurt) return;
      dealt = amount - this.lastHurt;
    }
    this.lastHurt = amount;
    this.timers.hurt = HURT_COOLDOWN;
    this.health = Math.max(0, this.health - dealt);
    this.view.hurt = HURT_TILT * (Math.random() < 0.5 ? -1 : 1);
    this.game.events.emit('player:hurt', { amount: dealt, source });
    if (this.health === 0) {
      this.dead = true;
      this.timers.dead = 0;
      this.sprinting = false;
      this.game.events.emit('player:died');
    }
  }

  heal(n) {
    if (!this.dead) this.health = Math.min(this.maxHealth, this.health + n);
  }

  eat(food) {
    this.hunger = Math.min(MAX_HUNGER, this.hunger + food);
  }

  knockback(vec) {
    this.velocity.add(vec);
    this.onGround = false;
  }

  teleport(x, y, z) {
    this.position.set(x, y, z);
    this.prevPosition.copy(this.position);
    this.velocity.set(0, 0, 0);
    this.fallStartY = y;
  }

  // True when a standing body with its feet at `feet` would not overlap any block.
  fitsAt(feet) {
    return !bodyBlocked(this.game.world, feet, HALF_WIDTH, BODY_HEIGHT);
  }

  // Nearest dry, open, non-canopy surface to the origin among loaded columns.
  findSpawn() {
    const world = this.game.world;
    for (let r = 0; r <= SPAWN_SEARCH_RADIUS; r++) {
      for (let z = -r; z <= r; z++) {
        for (let x = -r; x <= r; x++) {
          if (Math.max(Math.abs(x), Math.abs(z)) !== r || !world.isLoaded(x, z)) continue;
          const y = world.surfaceY(x, z);
          const block = BLOCKS[world.getId(x, y, z)];
          if (y < SEA_LEVEL || !block.solid || block.sway) continue;
          const feet = new THREE.Vector3(x + 0.5, y + 1, z + 0.5);
          if (this.fitsAt(feet)) return feet;
        }
      }
    }
    return new THREE.Vector3(0.5, world.surfaceY(0, 0) + 1, 0.5);
  }

  placeAtSpawn() {
    this.spawn ??= this.findSpawn();
    this.teleport(this.spawn.x, this.spawn.y, this.spawn.z);
  }

  respawn() {
    this.placeAtSpawn();
    this.health = this.maxHealth;
    this.hunger = MAX_HUNGER;
    this.exhaustion = 0;
    this.dead = false;
    this.flying = false;
    this.game.events.emit('player:respawn');
  }

  playStep(volume) {
    const p = this.position;
    const id = this.game.world.getId(Math.floor(p.x), Math.floor(p.y - 0.05), Math.floor(p.z));
    if (!BLOCKS[id]?.solid) return;
    this.game.audio?.play(`step_${stepSound(BLOCKS[id])}`, { volume });
  }

  advanceBob(dt) {
    const view = this.view;
    const v = this.velocity;
    const speed = Math.hypot(v.x, v.z);
    const walking = this.onGround && !this.flying && !this.inWater && !this.dead;
    view.bob += ((walking ? Math.min(1, speed / WALK_SPEED) : 0) - view.bob) * approach(BOB_RATE, dt);
    if (!walking) return;
    // One footfall per half turn of the phase.
    const before = Math.floor(view.bobPhase / Math.PI);
    view.bobPhase += (speed / STRIDE) * Math.PI * dt;
    if (Math.floor(view.bobPhase / Math.PI) !== before) this.playStep(this.crouching ? 0.25 : 0.55);
  }

  placeCamera(dt) {
    const view = this.view;
    const cam = this.camera;
    view.time += dt;
    this.advanceBob(dt);

    let eyeTarget = this.crouching ? CROUCH_EYE : EYE;
    if (this.dead) eyeTarget = DEAD_EYE;
    view.eye += (eyeTarget - view.eye) * approach(EYE_RATE, dt);
    view.dip -= view.dip * approach(LAND_RECOVER, dt);
    view.hurt -= view.hurt * approach(HURT_RECOVER, dt);

    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const lateral = this.velocity.x * cos - this.velocity.z * sin;
    const rollTarget = this.dead ? DEAD_ROLL : -lateral * STRAFE_ROLL;
    view.roll += (rollTarget - view.roll) * approach(ROLL_RATE, dt);

    const bobY = (Math.abs(Math.sin(view.bobPhase)) - 0.5) * BOB_Y * view.bob;
    const bobX = Math.cos(view.bobPhase) * BOB_X * view.bob;
    const alpha = this.frozen ? 1 : this.accumulator / FIXED_DT;
    cam.position.lerpVectors(this.prevPosition, this.position, alpha);
    cam.position.x += cos * bobX;
    cam.position.z -= sin * bobX;
    cam.position.y += view.eye + bobY - view.dip;

    const breath = Math.sin(view.time * BREATH_RATE) * BREATH_PITCH;
    cam.rotation.set(this.pitch + breath, this.yaw, view.roll + view.hurt);

    const moving = Math.hypot(this.velocity.x, this.velocity.z) > WALK_SPEED * 0.5;
    const fovTarget = this.game.settings.get('fov') + (this.sprinting && moving ? SPRINT_FOV_KICK : 0);
    view.fov += (fovTarget - view.fov) * approach(FOV_RATE, dt);
    if (Math.abs(cam.fov - view.fov) > 0.01) {
      cam.fov = view.fov;
      cam.updateProjectionMatrix();
    }

    const camCell = this.game.world.getId(Math.floor(cam.position.x), Math.floor(cam.position.y), Math.floor(cam.position.z));
    this.eyeInWater = camCell === BLOCK.WATER;
    this.game.render.uniforms.uUnderwater.value = this.eyeInWater ? 1 : 0;
  }
}
