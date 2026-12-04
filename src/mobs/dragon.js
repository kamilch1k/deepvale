// The Ashwing dragon, a boss that lives on a mountain roost. Behaviour states: perched (breathing, looking
// about, healing) -> alerted (roar, take off) -> circling (banked orbits 25-40 m over the player, fireball
// volleys) <-> diving (a strafing run breathing fire) and landing -> grounded (bite, tail swipe, short fire
// bursts; open to melee) -> back up; returning to the roost when the player is far or dead; dying (falls,
// crashes, lies, sinks). Loot and mob:killed come from the mob manager's damage(), as for every mob.
import * as THREE from 'three';
import { BLOCKS } from '../blocks/registry.js';
import { DragonBody, PIVOT, FLAP_RATE, FLAP_RATE_GAIN } from './dragonBody.js';
import { DragonFlight } from './dragonFlight.js';
import { DragonAttacks } from './dragonAttacks.js';

const BOSS_NAME = 'Ashwing Dragon';
const HEALTH = 300;
const RADIUS = 3;
const HEIGHT = 3;

const ALERT_RANGE = 60;
const LEASH_ROOST = 110;
const LEASH_DRAGON = 90;
const BOSS_RANGE = 120;
const HEAL_RATE = 1.5;
const LOW_HEALTH = 0.4;
// Melee (a hit from within this distance of the body centre) only bites when the dragon is low or down.
const MELEE_FROM = 7.5;

const ROAR_TIME = 2.4;
const ROAR_AT = 0.3;
const TAKEOFF_CLIMB = 18;
const TAKEOFF_SPEED = 6;
const TAKEOFF_DONE = 10;
const CLEARANCE = 8;

const ORBIT_RADIUS = 32;
const ORBIT_LEAD = 0.55;
const ALTITUDE = [25, 40];
const ALTITUDE_RATE = 0.15;
const CRUISE = 15;
const ATTACK_GAP = [5, 8];
const LOW_ATTACK_GAP = [3, 5.5];
const DIVE_CHANCE = 0.55;
const VOLLEY = [3, 5];
const VOLLEY_RANGE = 80;
const VOLLEY_FACING = 0.9;
const VOLLEY_MIN_RANGE = 15;
const VOLLEY_MAX_TIME = 8;
const CIRCLE_ROAR_CHANCE = 0.04;

const DIVE_SPEED = 21;
const DIVE_ABOVE = 4;
const DIVE_CLEARANCE = 3;
const DIVE_MAX_TIME = 9;
// Within this of the player the run counts as made; once the player is behind, it pulls up.
const DIVE_PASS = 18;
// The run-up before a dive: out to this distance from the player (or this share of it, or for this long).
const RUNUP = 70;
const RUNUP_DONE = 0.9;
const RUNUP_MAX_TIME = 6;
// Ground this far past the player still counts on a dive, so it does not skim into a bank behind them.
const DIVE_LOOK_PAST = 6;
const BREATH_START = 26;
const BREATH_FACING = 0.6;
const DIVE_BREATH = 2.2;

const LAND_INTERVAL = 60;
const LOW_LAND_INTERVAL = 25;
const LAND_DISTANCE = 11;
const LAND_RETRY = 15;
const LAND_SLOW = 0.5;
const LAND_SPEED = [2, 16];
const LAND_GLIDE = 0.5;
const LAND_HOVER = 3;
const LAND_SINK_AIM = 1.5;
const LAND_FLARE = 15;
const LEGS_DOWN = 8;
const TOUCHDOWN = 0.6;
const TOUCHDOWN_REACH = 1.5;
const RETURN_ALTITUDE = 20;
const RETURN_DESCEND = 25;

const GROUND_TIME = 16;
const WALK_SPEED = 3.2;
const STRIDE = 2.4;
const BITE_RANGE = 4;
const SWIPE_BEHIND = -2;
const SWIPE_RANGE = 7.5;
const CLOSE = 5;
const GROUND_BREATH = [7, 18];
const GROUND_BREATH_TIME = 1.6;
const GROUND_BREATH_COOLDOWN = 5;
const GROUND_BREATH_FACING = 0.35;
const MOVE_GAP = 0.6;

const CORPSE_TIME = 25;
const CORPSE_ROLL = 1.25;
const CORPSE_DROP = 1.1;
const CORPSE_EASE = 3;
const SINK_TIME = 4;
const SINK_DEPTH = 3.5;
const DUST = 0x6b5f52;
const DUST_SCALE = 2.5;
const SPARK_COUNT = 8;

// Pose a state or attack sets only while it wants it.
const REST = { jaw: 0, lunge: 0, swipe: 0, neckYaw: 0, neckPitch: 0 };

const between = ([lo, hi]) => lo + Math.random() * (hi - lo);
const tmp = new THREE.Vector3();
const tmp2 = new THREE.Vector3();

export class Dragon {
  constructor(game, roost) {
    this.game = game;
    this.kind = 'dragon';
    this.hostile = true;
    this.roost = roost;
    this.home = new THREE.Vector3(roost.x + 0.5, roost.y, roost.z + 0.5);
    this.position = this.home.clone();
    this.velocity = new THREE.Vector3();
    this.maxHealth = HEALTH;
    this.health = HEALTH;
    this.radius = RADIUS;
    this.height = HEIGHT;
    this.dead = false;
    this.remove = false;

    this.body = new DragonBody(game);
    this.object3d = this.body.object3d;
    this.animator = this.body.animator;
    this.flight = new DragonFlight(game.world, this.position, this.velocity, Math.random() * Math.PI * 2);
    this.attacks = new DragonAttacks(this);

    this.state = 'perched';
    this.stateTime = 0;
    this.attackTimer = between(ATTACK_GAP);
    this.landTimer = LAND_INTERVAL;
    this.lowLanded = false;
    this.diveClosed = false;
    this.volleyFired = false;
    this.moveGap = 0;
    this.breathCooldown = 0;
    this.landSpot = new THREE.Vector3();
    this.bossShown = false;
    this.corpseTime = 0;
    this.drop = 0;
    this.sink = 0;
    this.body.update(0, this.position, this.flight, 0, 0);
  }

  player() {
    return this.game.player;
  }

  distanceToPlayer() {
    const p = this.player().position;
    return Math.hypot(p.x - this.position.x, p.z - this.position.z);
  }

  centre(out = tmp2) {
    return out.set(this.position.x, this.position.y + PIVOT, this.position.z);
  }

  mouthWorld(out) {
    return this.body.mouthWorld(out);
  }

  tailWorld(out) {
    return this.body.tailWorld(out);
  }

  // Body forward including pitch.
  facing(out = new THREE.Vector3()) {
    const f = this.flight;
    const c = Math.cos(f.pitch);
    return out.set(Math.sin(f.heading) * c, Math.sin(f.pitch), Math.cos(f.heading) * c);
  }

  airborne() {
    return this.state !== 'perched' && this.state !== 'grounded' && !(this.state === 'alerted' && this.stateTime < ROAR_TIME);
  }

  go(state) {
    this.state = state;
    this.stateTime = 0;
  }

  roar() {
    this.game.events.emit('dragon:roar', { pos: this.mouthWorld(new THREE.Vector3()) });
  }

  dust() {
    const fwd = this.flight.forward(tmp);
    for (const along of [-2.5, 0, 2.5]) {
      this.game.fx?.puff(tmp2.copy(this.position).addScaledVector(fwd, along), DUST, DUST_SCALE);
    }
  }

  // Contract: takes damage, returns the damage taken. Melee glances off a healthy dragon in the air.
  hurt(amount, fromPos) {
    if (this.dead || amount <= 0) return 0;
    const melee = fromPos && fromPos.distanceTo(this.centre()) < MELEE_FROM;
    if (melee && this.airborne() && this.health / this.maxHealth >= LOW_HEALTH) {
      this.game.fx?.sparks(tmp.lerpVectors(fromPos, this.centre(), 0.6), SPARK_COUNT);
      return 0;
    }
    const wasHigh = this.health / this.maxHealth >= LOW_HEALTH;
    this.health = Math.max(0, this.health - amount);
    this.body.hurtFlash();
    if (this.health === 0) {
      this.die();
      return amount;
    }
    if (wasHigh && this.health / this.maxHealth < LOW_HEALTH) {
      this.roar();
      if (!this.lowLanded) this.landTimer = 0;
    }
    if (this.state === 'perched' || this.state === 'returning') this.go('alerted');
    return amount;
  }

  die() {
    this.dead = true;
    this.attacks.stop();
    this.go('dying');
    this.animator.set({ limp: 1, flap: 0, fold: 0.4, jaw: 0.4, lunge: 0, swipe: 0, walk: 0 });
  }

  update(dt) {
    this.stateTime += dt;
    if (this.dead) {
      this.decay(dt);
    } else {
      this.checkLeash();
      this.animator.set(REST);
      this[this.state](dt);
      this.attacks.update(dt);
      this.animator.set(this.attacks.pose());
    }
    this.body.update(dt, this.position, this.flight, this.sink, this.attacks.throat);
    this.updateBossBar();
  }

  checkLeash() {
    if (this.state === 'perched' || this.state === 'returning') return;
    const p = this.player().position;
    const fromRoost = Math.hypot(p.x - this.home.x, p.z - this.home.z);
    if (this.player().dead || (fromRoost > LEASH_ROOST && this.distanceToPlayer() > LEASH_DRAGON)) {
      this.attacks.stop();
      this.go('returning');
    }
  }

  perched(dt) {
    const t = this.animator.time;
    this.position.x = this.home.x;
    this.position.z = this.home.z;
    this.flight.stand(dt);
    this.animator.set({ fold: 1, flap: 0, tuck: 0, walk: 0, jaw: 0, neckYaw: Math.sin(t * 0.25) * 0.7, neckPitch: 0.15 + Math.sin(t * 0.17) * 0.1, tailYaw: 0 });
    const p = this.player();
    if (this.distanceToPlayer() > ALERT_RANGE) this.health = Math.min(this.maxHealth, this.health + HEAL_RATE * dt);
    else if (!p.dead && this.centre().distanceTo(p.position) < ALERT_RANGE) this.go('alerted');
  }

  alerted(dt) {
    if (this.stateTime < ROAR_TIME) {
      this.flight.walk(this.player().position, 0, dt);
      if (this.stateTime - dt < ROAR_AT && this.stateTime >= ROAR_AT) this.roar();
      const rearing = this.stateTime > ROAR_AT && this.stateTime < ROAR_TIME * 0.8;
      this.animator.set({ fold: rearing ? 0.45 : 1, flap: 0, tuck: 0, walk: 0, jaw: rearing ? 1 : 0, neckPitch: rearing ? -0.7 : 0, neckYaw: 0 });
      return;
    }
    if (this.stateTime - dt < ROAR_TIME) this.dust();
    const target = tmp.copy(this.position).addScaledVector(this.flight.forward(tmp2), 25);
    target.y = this.position.y + TAKEOFF_CLIMB;
    this.flight.fly(target, TAKEOFF_SPEED, dt, CLEARANCE);
    this.body.flyPose(this.flight);
    if (this.flight.heightAboveGround() <= TAKEOFF_DONE) return;
    // A fresh climb gets a full orbit before the first pass, so it never dives straight off the ground.
    this.attackTimer = between(ATTACK_GAP);
    this.go('circling');
  }

  // Orbit the player, aiming at a point a little ahead around the circle so the path stays smooth.
  circling(dt) {
    const p = this.player().position;
    const angle = Math.atan2(this.position.z - p.z, this.position.x - p.x) + ORBIT_LEAD;
    const altitude = THREE.MathUtils.lerp(ALTITUDE[0], ALTITUDE[1], 0.5 + 0.5 * Math.sin(this.animator.time * ALTITUDE_RATE));
    const target = tmp.set(p.x + Math.cos(angle) * ORBIT_RADIUS, p.y + altitude, p.z + Math.sin(angle) * ORBIT_RADIUS);
    this.flight.fly(target, CRUISE, dt, CLEARANCE);
    this.body.flyPose(this.flight);
    this.body.aimNeck(this.attacks.playerChest(tmp));

    this.landTimer -= dt;
    this.attackTimer -= dt;
    if (Math.random() < CIRCLE_ROAR_CHANCE * dt) this.roar();
    if (this.attackTimer > 0 || this.attacks.busy) return;
    if (this.landTimer <= 0) {
      this.startLanding();
      return;
    }
    const low = this.health / this.maxHealth < LOW_HEALTH;
    this.attackTimer = between(low ? LOW_ATTACK_GAP : ATTACK_GAP);
    this.diveClosed = false;
    this.go(Math.random() < DIVE_CHANCE ? 'lining' : 'volleying');
  }

  // Before a strafing run, swing out from the player far enough to turn and come back at them head on:
  // its turn circle is too wide to dive straight in off the orbit.
  lining(dt) {
    const p = this.player().position;
    const out = tmp.set(this.position.x - p.x, 0, this.position.z - p.z);
    const dist = out.length();
    out.multiplyScalar(RUNUP / Math.max(dist, 1)).add(p);
    out.y = this.position.y;
    this.flight.fly(out, CRUISE, dt, CLEARANCE);
    this.body.flyPose(this.flight);
    this.body.aimNeck(this.attacks.playerChest(tmp2));
    if (dist >= RUNUP * RUNUP_DONE || this.stateTime > RUNUP_MAX_TIME) this.go('diving');
  }

  // Break off the orbit, turn on the player at height and loose a volley of fireballs once facing it.
  volleying(dt) {
    const p = this.player().position;
    this.flight.fly(tmp.set(p.x, this.position.y, p.z), CRUISE, dt, CLEARANCE);
    this.body.flyPose(this.flight);
    this.body.aimNeck(this.attacks.playerChest(tmp));
    const to = tmp.subVectors(p, this.position).setY(0);
    const dist = to.length();
    const facing = to.dot(this.flight.forward(tmp2)) > dist * VOLLEY_FACING;
    if (!this.attacks.volley && facing && dist < VOLLEY_RANGE && !this.volleyFired) {
      this.attacks.startVolley(Math.round(between(VOLLEY)));
      this.volleyFired = true;
    }
    const done = this.volleyFired && !this.attacks.volley;
    if (done || dist < VOLLEY_MIN_RANGE || this.stateTime > VOLLEY_MAX_TIME) {
      this.volleyFired = false;
      this.go('circling');
    }
  }

  // A strafing run: low over the player, breathing fire once close and facing, then pull up and away.
  diving(dt) {
    const chest = this.attacks.playerChest(tmp);
    chest.y += DIVE_ABOVE;
    const lookLimit = Math.hypot(chest.x - this.position.x, chest.z - this.position.z) + DIVE_LOOK_PAST;
    this.flight.fly(chest, DIVE_SPEED, dt, DIVE_CLEARANCE, lookLimit);
    this.body.flyPose(this.flight);
    this.body.aimNeck(this.attacks.playerChest(tmp));
    const mouth = this.mouthWorld(tmp2);
    const to = this.attacks.playerChest(tmp).sub(mouth);
    const dist = to.length();
    if (!this.attacks.breath && dist < BREATH_START && to.dot(this.facing()) > dist * Math.cos(BREATH_FACING)) {
      this.attacks.startBreath(DIVE_BREATH);
    }
    if (dist < DIVE_PASS) this.diveClosed = true;
    const passed = this.diveClosed && to.setY(0).dot(this.flight.forward(tmp2)) < 0;
    if ((passed && !this.attacks.breath) || this.stateTime > DIVE_MAX_TIME) this.go('circling');
  }

  // Land between the player and the dragon, on dry ground; give up for a while over water.
  startLanding() {
    const p = this.player().position;
    const away = tmp.set(this.position.x - p.x, 0, this.position.z - p.z).normalize();
    const spot = this.landSpot.copy(p).addScaledVector(away, LAND_DISTANCE);
    spot.y = this.flight.groundAt(spot.x, spot.z);
    if (BLOCKS[this.game.world.getId(spot.x, spot.y - 1, spot.z)].shape === 'liquid') {
      this.landTimer = LAND_RETRY;
      return;
    }
    this.go('landing');
  }

  // Glide in and flare over the spot; true on touchdown.
  descendTo(spot, dt) {
    const reach = Math.hypot(spot.x - this.position.x, spot.z - this.position.z);
    const target = tmp.copy(spot);
    // Aimed a little below the spot so the last metre does not creep; the ground stops it.
    target.y += Math.max(0, reach - LAND_HOVER) * LAND_GLIDE - LAND_SINK_AIM;
    const speed = THREE.MathUtils.clamp(reach * LAND_SLOW, LAND_SPEED[0], LAND_SPEED[1]);
    this.flight.fly(target, speed, dt, reach > LAND_FLARE ? CLEARANCE : null);
    this.body.flyPose(this.flight);
    const height = this.flight.heightAboveGround();
    if (reach < LAND_FLARE) this.animator.set({ flap: 1, flapRate: FLAP_RATE + FLAP_RATE_GAIN });
    if (height < LEGS_DOWN) this.animator.set({ tuck: 0 });
    if (reach > TOUCHDOWN_REACH || height > TOUCHDOWN) return false;
    this.dust();
    this.game.audio?.play('thump', { pos: this.position, pitch: 0.4 });
    this.velocity.set(0, 0, 0);
    this.flight.speed = 0;
    return true;
  }

  landing(dt) {
    this.body.aimNeck(this.attacks.playerChest(tmp));
    if (!this.descendTo(this.landSpot, dt)) return;
    const low = this.health / this.maxHealth < LOW_HEALTH;
    if (low) this.lowLanded = true;
    this.landTimer = low ? LOW_LAND_INTERVAL : LAND_INTERVAL;
    this.go('grounded');
  }

  returning(dt) {
    const reach = Math.hypot(this.home.x - this.position.x, this.home.z - this.position.z);
    if (reach > RETURN_DESCEND) {
      this.flight.fly(tmp.copy(this.home).setY(this.home.y + RETURN_ALTITUDE), CRUISE, dt, CLEARANCE);
      this.body.flyPose(this.flight);
      return;
    }
    if (this.descendTo(this.home, dt)) this.go('perched');
  }

  // On the ground: bite what is in front, sweep the tail at what is behind, burn what is a little way off.
  grounded(dt) {
    const p = this.player().position;
    const a = this.attacks;
    this.moveGap -= dt;
    this.breathCooldown -= dt;
    this.body.aimNeck(this.attacks.playerChest(tmp));
    let speed = 0;
    if (!a.busy && this.moveGap <= 0) speed = this.chooseGroundMove();
    if (a.busy) this.moveGap = MOVE_GAP;
    const walked = this.flight.walk(p, speed, dt);
    this.animator.set({ fold: 1, flap: 0, tuck: 0, walk: walked / STRIDE, tailYaw: 0 });
    if (this.stateTime > GROUND_TIME && !a.busy) this.go('alerted');
  }

  chooseGroundMove() {
    const a = this.attacks;
    const dist = this.distanceToPlayer();
    const ahead = tmp.subVectors(this.player().position, this.position).setY(0).dot(this.flight.forward(tmp2));
    if (this.mouthWorld(tmp).distanceTo(a.playerChest(tmp2)) < BITE_RANGE) {
      a.startMelee('bite');
    } else if (ahead < SWIPE_BEHIND && dist < SWIPE_RANGE) {
      a.startMelee('swipe');
    } else if (this.breathCooldown <= 0 && dist > GROUND_BREATH[0] && dist < GROUND_BREATH[1] && ahead > dist * Math.cos(GROUND_BREATH_FACING)) {
      a.startBreath(GROUND_BREATH_TIME);
      this.breathCooldown = GROUND_BREATH_COOLDOWN;
    } else if (dist > CLOSE) {
      return WALK_SPEED;
    }
    return 0;
  }

  // Dead: fall and crash, lie on its side a while, then sink away.
  decay(dt) {
    const f = this.flight;
    if (this.state === 'dying') {
      if (!f.fall(dt)) return;
      this.dust();
      this.game.audio?.play('thump', { pos: this.position, pitch: 0.35 });
      this.go('corpse');
    }
    this.corpseTime += dt;
    const k = 1 - Math.exp(-CORPSE_EASE * dt);
    f.bank += (Math.sign(f.bank || 1) * CORPSE_ROLL - f.bank) * k;
    f.pitch -= f.pitch * k;
    this.drop += (CORPSE_DROP - this.drop) * k;
    const sink = Math.max(0, this.corpseTime - CORPSE_TIME) / SINK_TIME;
    this.sink = this.drop + sink * SINK_DEPTH;
    if (sink >= 1 && !this.remove) {
      this.remove = true;
      this.game.fx?.puff(this.position, DUST, DUST_SCALE);
    }
  }

  updateBossBar() {
    const engaged = !this.dead && this.state !== 'perched' && this.state !== 'returning' && this.distanceToPlayer() < BOSS_RANGE;
    if (engaged) this.game.ui?.bossBar(BOSS_NAME, this.health / this.maxHealth);
    else if (this.bossShown) this.game.ui?.bossBar(BOSS_NAME, null);
    this.bossShown = engaged;
  }

  dispose() {
    this.attacks.stop();
    if (this.bossShown) this.game.ui?.bossBar(BOSS_NAME, null);
    this.bossShown = false;
    this.body.dispose();
  }
}
