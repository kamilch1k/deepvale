// Cave crawler: lurks still in the dark, roars when it notices the player, charges low and fast,
// then leaps the last few metres. A pounce that connects hits hard; up close it bites.
import * as THREE from 'three';
import { Mob, between } from './mob.js';
import { MODEL_DIR } from './models.js';

export const CRAWLER_MODEL = { url: `${MODEL_DIR}crawler.glb`, idle: 'CaveCreature|Idle', axis: 'z', size: 1.9 };
const CLIPS = {
  idle: 'CaveCreature|Idle',
  walk: 'CaveCreature|Walk',
  run: 'CaveCreature|Running_Charge',
  bite: 'CaveCreature|Bite',
  pounce: 'CaveCreature|Pounce_Successful',
  roar: 'CaveCreature|Roar',
};
const SPEC = { health: 16, radius: 0.5, height: 0.8, hostile: true, tipAxis: 'z' };

const LURK_SPEED = 0.7;
const CHARGE_SPEED = 4.6;
// Ground speeds the walk and run clips match at normal playback.
const WALK_CLIP_SPEED = 0.45;
const RUN_CLIP_SPEED = 1.5;
const MAX_PLAYBACK = 3.2;
const SIGHT_RANGE = 18;
const HEAR_RANGE = 7;
const SENSE_INTERVAL = 0.3;
const MEMORY = 8;
const ROAR_MIN_RANGE = 8;
const ROAR_PLAYBACK = 1.4;
const ROAR_TIME = 2.5 / ROAR_PLAYBACK;
const POUNCE_RANGE = [2.2, 5];
const POUNCE_SPEED = 7.5;
const POUNCE_LIFT = 5.5;
const POUNCE_DAMAGE = 5;
const POUNCE_COOLDOWN = 3;
const POUNCE_HIT_REACH = 1.1;
// The pounce clip's crouch and leap; the rest of the clip mauls a caught victim, which we skip.
const POUNCE_CLIP_START = 0.2;
const POUNCE_PLAYBACK = 1.6;
const POUNCE_WINDUP = 0.2;
const RECOVER_TIME = 0.9;
const BITE_RANGE = 1.35;
const BITE_DAMAGE = 3;
const BITE_AT = 0.35;
const BITE_PLAYBACK = 1.2;
const BITE_COOLDOWN = 0.8;
const PLAYER_KNOCK = 5;
const PLAYER_KNOCK_LIFT = 3;
const LURK_TIME = [4, 12];
const PROWL_TIME = [2, 5];

const heading = new THREE.Vector3();
const shove = new THREE.Vector3();

export class Crawler extends Mob {
  static spec = SPEC;

  constructor(game, position) {
    super(game, 'crawler', position, SPEC);
    this.useModel(CRAWLER_MODEL, CLIPS);
    this.state = 'lurk';
    this.stateTime = 0;
    this.target = new THREE.Vector3();
    this.memory = 0;
    this.senseTimer = Math.random() * SENSE_INTERVAL;
    this.pounceCooldown = 0;
    this.biteCooldown = 0;
    this.connected = false;
    this.leaping = false;
    this.prowling = false;
    this.moodTimer = between(LURK_TIME);
    this.wanderState = {};
  }

  setState(state) {
    this.state = state;
    this.stateTime = 0;
  }

  onHurt(amount, fromPos) {
    if (!fromPos) return;
    this.target.copy(this.player().position);
    this.memory = MEMORY;
    if (this.state === 'lurk' || this.state === 'roar') this.setState('charge');
  }

  think(dt) {
    this.stateTime += dt;
    this.pounceCooldown -= dt;
    this.biteCooldown -= dt;
    this.sense(dt);
    if (this.state === 'lurk') this.lurk(dt);
    else if (this.state === 'roar') this.roar(dt);
    else if (this.state === 'charge') this.charge(dt);
    else if (this.state === 'pounce') this.pounce(dt);
    else if (this.state === 'bite') this.bite(dt);
    else this.recover(dt);
  }

  sense(dt) {
    const player = this.player();
    this.memory -= dt;
    this.senseTimer -= dt;
    if (player.dead) {
      this.memory = 0;
      if (this.state !== 'lurk') this.setState('lurk');
      return;
    }
    if (this.senseTimer > 0) return;
    this.senseTimer = SENSE_INTERVAL;
    const d = this.distanceTo(player.position);
    if (d < HEAR_RANGE || (d < SIGHT_RANGE && this.canSee(player.eye()))) {
      this.target.copy(player.position);
      if (this.state === 'lurk') this.notice(d);
      this.memory = MEMORY;
    }
  }

  notice(distance) {
    this.sound('crawler_screech');
    if (distance < ROAR_MIN_RANGE) {
      this.setState('charge');
      return;
    }
    this.setState('roar');
    this.go(null, 0);
    this.animator?.once('roar', { speed: ROAR_PLAYBACK });
  }

  move(dir, speed, dt) {
    this.go(dir, speed, dt);
    if (!dir) this.animator?.play('idle');
    else if (speed > CHARGE_SPEED / 2) this.animator?.play('run', Math.min(MAX_PLAYBACK, speed / RUN_CLIP_SPEED));
    else this.animator?.play('walk', Math.min(MAX_PLAYBACK, speed / WALK_CLIP_SPEED));
  }

  lurk(dt) {
    this.moodTimer -= dt;
    if (this.moodTimer <= 0) {
      this.prowling = !this.prowling;
      this.moodTimer = between(this.prowling ? PROWL_TIME : LURK_TIME);
    }
    if (!this.prowling) {
      this.move(null, 0, dt);
      return;
    }
    this.body.wander(this.wanderState, dt, heading);
    if (!this.body.steer(heading)) this.wanderState.heading += Math.PI;
    this.move(heading, LURK_SPEED, dt);
  }

  roar(dt) {
    this.faceToward(this.player().position, dt);
    if (this.stateTime > ROAR_TIME) this.setState('charge');
  }

  charge(dt) {
    if (this.memory <= 0) {
      this.setState('lurk');
      return;
    }
    const player = this.player();
    const d = this.distanceTo(player.position);
    if (d < BITE_RANGE) {
      if (this.biteCooldown > 0) {
        this.faceToward(player.position, dt);
        this.move(null, 0, dt);
        return;
      }
      this.setState('bite');
      this.connected = false;
      this.move(null, 0, dt);
      this.animator?.once('bite', { speed: BITE_PLAYBACK });
      return;
    }
    const [near, far] = POUNCE_RANGE;
    if (d > near && d < far && this.body.onGround && this.pounceCooldown <= 0 && this.canSee(player.eye())) {
      this.setState('pounce');
      this.connected = false;
      this.move(null, 0, dt);
      this.animator?.once('pounce', { speed: POUNCE_PLAYBACK, start: POUNCE_CLIP_START });
      return;
    }
    this.body.seek(this.target, heading);
    this.move(this.body.steer(heading) ? heading : null, CHARGE_SPEED, dt);
  }

  // Crouch for a beat, leap at the player, and land.
  pounce(dt) {
    const player = this.player();
    if (this.stateTime < POUNCE_WINDUP) {
      this.faceToward(player.position, dt);
      return;
    }
    if (!this.leaping) {
      this.leaping = true;
      this.body.seek(player.position, heading);
      this.body.move(heading, POUNCE_SPEED);
      this.velocity.set(heading.x * POUNCE_SPEED, POUNCE_LIFT, heading.z * POUNCE_SPEED);
      this.body.onGround = false;
      this.pounceCooldown = POUNCE_COOLDOWN;
      return;
    }
    if (!this.connected && this.touches(player, POUNCE_HIT_REACH)) {
      this.connected = true;
      this.strikePlayer(POUNCE_DAMAGE);
    }
    if (this.body.onGround || this.body.inWater) {
      this.leaping = false;
      this.setState('recover');
      this.animator?.cancel();
      this.move(null, 0, dt);
    }
  }

  bite(dt) {
    const player = this.player();
    this.faceToward(player.position, dt);
    const progress = this.animator ? this.animator.progress() : -1;
    if (!this.connected && (progress >= BITE_AT || progress < 0)) {
      this.connected = true;
      if (this.touches(player, BITE_RANGE)) this.strikePlayer(BITE_DAMAGE);
    }
    if (progress < 0) {
      this.biteCooldown = BITE_COOLDOWN;
      this.setState('charge');
    }
  }

  recover(dt) {
    this.faceToward(this.player().position, dt);
    if (this.stateTime > RECOVER_TIME) this.setState('charge');
  }

  touches(player, reach) {
    const p = player.position;
    const dy = p.y - this.position.y;
    return this.distanceTo(p) < reach + this.radius && dy > -1 && dy < this.height + 1;
  }

  strikePlayer(damage) {
    const player = this.player();
    if (player.dead) return;
    player.damage(damage, 'crawler');
    shove.set(player.position.x - this.position.x, 0, player.position.z - this.position.z).normalize();
    player.knockback(shove.multiplyScalar(PLAYER_KNOCK).setY(PLAYER_KNOCK_LIFT));
  }
}
