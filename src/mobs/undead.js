// The risen dead: shamble about and close on the player once they see them; a clawing swing lands
// partway through the attack clip. Daylight on open sky burns them down slowly. Their groans come
// from the audio system's idle calls.
import * as THREE from 'three';
import { Mob, between } from './mob.js';
import { MODEL_DIR } from './models.js';

export const UNDEAD_MODEL = { url: `${MODEL_DIR}undead.glb`, idle: 'Idle', axis: 'y', size: 1.72 };
const CLIPS = { idle: 'Idle', walk: 'Walk1', attack: 'Attack1.001' };
const SPEC = { health: 20, radius: 0.32, height: 1.8, hostile: true, tipAxis: 'x' };

const WANDER_SPEED = 0.55;
const CHASE_SPEED = 1.3;
// Ground speed the walk clip matches at normal playback, after the model is fitted.
const WALK_CLIP_SPEED = 0.5;
const MAX_WALK_PLAYBACK = 2.8;
const SIGHT_RANGE = 24;
const SIGHT_INTERVAL = 0.35;
const MEMORY = 6;
const ATTACK_RANGE = 1.4;
const ATTACK_REACH = 2;
const ATTACK_HEIGHT = 1.5;
const ATTACK_DAMAGE = 3;
const ATTACK_PLAYBACK = 1.35;
// The swing crosses the body at this fraction of the attack clip.
const STRIKE_AT = 0.4;
const ATTACK_COOLDOWN = 0.5;
const PLAYER_KNOCK = 3.5;
const PLAYER_KNOCK_LIFT = 2.5;
const IDLE_TIME = [2, 6];
const WANDER_TIME = [3, 8];
const BURN_DAYLIGHT = 0.35;
const BURN_INTERVAL = 1;
const BURN_DAMAGE = 1;
const SMOKE_INTERVAL = 0.18;
const SMOKE_COLOR = 0x3b3632;

const heading = new THREE.Vector3();
const push = new THREE.Vector3();

export class Undead extends Mob {
  static spec = SPEC;

  constructor(game, position) {
    super(game, 'undead', position, SPEC);
    this.useModel(UNDEAD_MODEL, CLIPS);
    this.target = new THREE.Vector3();
    this.memory = 0;
    this.sightTimer = Math.random() * SIGHT_INTERVAL;
    this.cooldown = 0;
    this.striking = false;
    this.struck = false;
    this.wandering = false;
    this.wanderState = {};
    this.moodTimer = between(IDLE_TIME);
    this.burnTimer = 0;
    this.smokeTimer = 0;
  }

  onHurt(amount, fromPos) {
    if (!fromPos) return;
    this.target.copy(this.player().position);
    this.memory = MEMORY;
  }

  think(dt) {
    this.look(dt);
    this.cooldown -= dt;
    if (this.striking) this.strike(dt);
    else if (this.memory > 0) this.chase(dt);
    else this.roam(dt);
    this.burn(dt);
  }

  look(dt) {
    const player = this.player();
    this.memory -= dt;
    this.sightTimer -= dt;
    if (player.dead) {
      this.memory = 0;
      return;
    }
    if (this.sightTimer > 0) return;
    this.sightTimer = SIGHT_INTERVAL;
    if (this.distanceTo(player.position) < SIGHT_RANGE && this.canSee(player.eye())) {
      this.target.copy(player.position);
      this.memory = MEMORY;
    }
  }

  walk(dir, speed, dt) {
    this.go(dir, speed, dt);
    if (dir) this.animator?.play('walk', Math.min(MAX_WALK_PLAYBACK, speed / WALK_CLIP_SPEED));
    else this.animator?.play('idle');
  }

  chase(dt) {
    const player = this.player();
    const near = this.distanceTo(player.position) < ATTACK_RANGE
      && Math.abs(player.position.y - this.position.y) < ATTACK_HEIGHT;
    if (near && this.cooldown <= 0) {
      this.striking = true;
      this.struck = false;
      this.body.move(null, 0);
      this.animator?.once('attack', { speed: ATTACK_PLAYBACK });
      return;
    }
    if (near || this.distanceTo(this.target) < ATTACK_RANGE / 2) {
      this.walk(null, 0, dt);
      return;
    }
    this.body.seek(this.target, heading);
    this.walk(this.body.steer(heading) ? heading : null, CHASE_SPEED, dt);
  }

  strike(dt) {
    const player = this.player();
    this.faceToward(player.position, dt);
    const progress = this.animator ? this.animator.progress() : -1;
    if (!this.struck && (progress >= STRIKE_AT || progress < 0)) {
      this.struck = true;
      const reach = this.distanceTo(player.position) < ATTACK_REACH
        && Math.abs(player.position.y - this.position.y) < ATTACK_HEIGHT;
      if (reach && !player.dead) {
        player.damage(ATTACK_DAMAGE, 'undead');
        push.set(player.position.x - this.position.x, 0, player.position.z - this.position.z).normalize();
        player.knockback(push.multiplyScalar(PLAYER_KNOCK).setY(PLAYER_KNOCK_LIFT));
      }
    }
    if (progress < 0) {
      this.striking = false;
      this.cooldown = ATTACK_COOLDOWN;
    }
  }

  roam(dt) {
    this.moodTimer -= dt;
    if (this.moodTimer <= 0) {
      this.wandering = !this.wandering;
      this.moodTimer = between(this.wandering ? WANDER_TIME : IDLE_TIME);
    }
    if (!this.wandering) {
      this.walk(null, 0, dt);
      return;
    }
    this.body.wander(this.wanderState, dt, heading);
    if (!this.body.steer(heading)) this.wanderState.heading += Math.PI;
    this.walk(heading, WANDER_SPEED, dt);
  }

  burn(dt) {
    const daylight = this.game.render.uniforms.uDaylight.value;
    const head = this.eye();
    const burning = daylight > BURN_DAYLIGHT && !this.body.inWater && this.game.world.skyExposed(head.x, head.y, head.z);
    if (!burning) {
      this.burnTimer = 0;
      return;
    }
    this.smokeTimer -= dt;
    if (this.smokeTimer <= 0) {
      this.smokeTimer = SMOKE_INTERVAL;
      this.game.fx?.puff(head, SMOKE_COLOR);
    }
    this.burnTimer += dt;
    if (this.burnTimer >= BURN_INTERVAL) {
      this.burnTimer = 0;
      this.game.mobs.damage(this, BURN_DAMAGE, null);
    }
  }
}
