// Deer: graze in meadows, stroll a little, lift their heads at a noise, and bolt with the tail up
// when hurt, when the player runs close, or when the herd bolts. Procedural model (deerModel.js).
import * as THREE from 'three';
import { Mob, between } from './mob.js';
import { buildDeer } from './deerModel.js';
import { DeerRig } from './deerRig.js';

const SPEC = { health: 10, radius: 0.42, height: 1.35, hostile: false, tipAxis: 'z' };
const BUCK_CHANCE = 0.4;
const STROLL_SPEED = 0.9;
const FLEE_SPEED = 7.5;
const GRAZE_TIME = [4, 10];
const STROLL_TIME = [2, 5];
const ALERT_TIME = [1.5, 3];
const FLEE_TIME = [5, 8];
const SENSE_INTERVAL = 0.25;
// Calm deer notice a walking player this close, a running one much further off.
const WARY_RANGE = 6;
const STARTLE_RANGE = 16;
const HERD_RANGE = 14;
// Chance per look that a calm deer in earshot lifts its head and watches the player.
const ALERT_CHANCE = 0.1;

const heading = new THREE.Vector3();

export class Deer extends Mob {
  static spec = SPEC;

  constructor(game, position) {
    super(game, 'deer', position, SPEC);
    const { model, materials, bones } = buildDeer(Math.random() < BUCK_CHANCE);
    this.rig = new DeerRig(bones);
    this.attach({ model, materials, animator: this.rig });
    this.state = 'graze';
    this.timer = between(GRAZE_TIME);
    this.senseTimer = Math.random() * SENSE_INTERVAL;
    this.fleeFrom = new THREE.Vector3();
    this.wanderState = {};
    this.lookYaw = 0;
  }

  onHurt(amount, fromPos) {
    this.bolt(fromPos ?? this.player().position, true);
  }

  /** Runs from a point; `alarm` spreads the panic to nearby deer. */
  bolt(from, alarm) {
    if (this.dead) return;
    this.fleeFrom.copy(from);
    this.state = 'flee';
    this.timer = between(FLEE_TIME);
    if (!alarm) return;
    for (const other of this.game.mobs.list) {
      if (other !== this && other.kind === 'deer' && other.state !== 'flee' && other.distanceTo(this.position) < HERD_RANGE) {
        other.bolt(from, false);
      }
    }
  }

  think(dt) {
    this.timer -= dt;
    this.sense(dt);
    if (this.state === 'flee') this.flee(dt);
    else if (this.state === 'stroll') this.stroll(dt);
    else this.stand(dt);
    this.rig.set({
      speed: Math.hypot(this.velocity.x, this.velocity.z),
      graze: this.state === 'graze',
      alert: this.state === 'alert',
      look: this.lookYaw,
      flag: this.state === 'flee',
    });
  }

  sense(dt) {
    this.senseTimer -= dt;
    if (this.senseTimer > 0 || this.state === 'flee') return;
    this.senseTimer = SENSE_INTERVAL;
    const player = this.player();
    if (player.dead) return;
    const d = this.distanceTo(player.position);
    const loud = player.sprinting && !player.crouching;
    if ((loud && d < STARTLE_RANGE) || (!player.crouching && d < WARY_RANGE)) {
      this.bolt(player.position, true);
    } else if (d < STARTLE_RANGE && this.state !== 'alert' && Math.random() < ALERT_CHANCE) {
      this.state = 'alert';
      this.timer = between(ALERT_TIME);
    }
    const toPlayer = Math.atan2(player.position.x - this.position.x, player.position.z - this.position.z);
    this.lookYaw = this.state === 'alert' ? Math.atan2(Math.sin(toPlayer - this.body.yaw), Math.cos(toPlayer - this.body.yaw)) : 0;
  }

  stand(dt) {
    this.go(null, 0, dt);
    if (this.timer > 0) return;
    this.state = this.state === 'graze' && Math.random() < 0.6 ? 'stroll' : 'graze';
    this.timer = between(this.state === 'stroll' ? STROLL_TIME : GRAZE_TIME);
  }

  stroll(dt) {
    this.body.wander(this.wanderState, dt, heading);
    if (!this.body.steer(heading)) this.wanderState.heading += Math.PI;
    this.go(heading, STROLL_SPEED, dt);
    if (this.timer <= 0) {
      this.state = 'graze';
      this.timer = between(GRAZE_TIME);
    }
  }

  flee(dt) {
    this.body.flee(this.fleeFrom, heading);
    this.go(this.body.steer(heading) ? heading : null, FLEE_SPEED, dt);
    if (this.timer <= 0) {
      this.state = 'alert';
      this.timer = between(ALERT_TIME);
    }
  }
}
