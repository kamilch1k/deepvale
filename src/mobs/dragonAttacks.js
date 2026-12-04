// The dragon's attacks: a fire-breath stream (a cone of fire particles that lags behind its aim, burns
// what it touches and hurts the player inside it), fireball volleys through game.projectiles, and the
// grounded bite and tail swipe. The behaviour (dragon.js) decides when; this does the how.
import * as THREE from 'three';
import { burnBlocks } from './dragonFireball.js';

const BREATH_RANGE = 22;
const CONE_HALF = 0.32;
// Player damage inside the cone: 2 per second, landed as 1 point per half second (the player's hurt cooldown).
const BREATH_TICK = 0.5;
const BREATH_TICK_DAMAGE = 1;
const AIM_EASE = 2.4;
const MAX_AIM = 1.0;
const FLAME_RATE = 50;
const SCORCH_INTERVAL = 0.35;
const SCORCH_RADIUS = 1.2;
const THROAT_RATE = 4;
const CHARGE_TIME = 0.45;

const FIREBALL_SPEED = 34;
const FIREBALL_DAMAGE = 5;
const VOLLEY_GAP = 0.45;
const LEAD = 0.8;

const MELEE = {
  bite: { time: 0.9, hit: 0.38, reach: 3.4, damage: 6, push: 6, lift: 3 },
  swipe: { time: 1.2, hit: 0.6, reach: 4.2, damage: 6, push: 11, lift: 5 },
};
const BITE_LUNGE = 0.45;
const SWIPE_WINDUP = 0.3;
const SWIPE_FOLLOW = 0.75;
const SWIPE_ARC = 1.4;

const CHEST = 1.2;
const CONE_COS = Math.cos(CONE_HALF);
const AIM_COS = Math.cos(MAX_AIM);

export class DragonAttacks {
  constructor(dragon) {
    this.dragon = dragon;
    this.game = dragon.game;
    this.breath = null;
    this.volley = null;
    this.melee = null;
    this.throat = 0;
    this.aim = new THREE.Vector3(0, 0, 1);
    this.mouth = new THREE.Vector3();
    this.target = new THREE.Vector3();
    this.toPlayer = new THREE.Vector3();
  }

  get busy() {
    return !!(this.breath || this.volley || this.melee);
  }

  playerChest(out = this.target) {
    const p = this.game.player.position;
    return out.set(p.x, p.y + CHEST, p.z);
  }

  startBreath(duration) {
    if (this.breath) return;
    this.dragon.mouthWorld(this.mouth);
    this.aim.subVectors(this.playerChest(), this.mouth).normalize();
    // Muted or without audio, play() gives null: the stream then simply has no voice to move or stop.
    const voice = this.game.audio?.play('fire_breath', { pos: this.mouth }) ?? null;
    this.breath = { time: 0, duration, emit: 0, tick: 0, scorch: 0, voice };
  }

  startVolley(count) {
    if (!this.volley) this.volley = { left: count, timer: CHARGE_TIME };
  }

  startMelee(kind) {
    if (!this.melee) this.melee = { kind, time: 0, struck: false };
  }

  stop() {
    this.breath?.voice?.stop();
    this.breath = null;
    this.volley = null;
    this.melee = null;
  }

  // Animator targets the attacks want this frame (jaw, lunge, swipe), merged by the behaviour.
  pose() {
    const out = {};
    if (this.breath || this.volley) out.jaw = this.breath ? 1 : 0.6;
    const m = this.melee;
    if (m?.kind === 'bite') {
      out.lunge = m.time < BITE_LUNGE ? 1 : 0;
      out.jaw = m.time < MELEE.bite.hit + 0.1 ? 1 : 0;
    } else if (m?.kind === 'swipe') {
      out.swipe = m.time < SWIPE_WINDUP ? -0.6 : m.time < SWIPE_FOLLOW ? SWIPE_ARC : 0;
    }
    return out;
  }

  update(dt) {
    const hot = this.breath || (this.volley && this.volley.timer < CHARGE_TIME) ? 1 : 0;
    this.throat += (hot - this.throat) * (1 - Math.exp(-THROAT_RATE * dt));
    if (this.breath) this.updateBreath(dt);
    if (this.volley) this.updateVolley(dt);
    if (this.melee) this.updateMelee(dt);
  }

  // The stream's aim eases toward the player, so a running target can slip out of it.
  updateBreath(dt) {
    const b = this.breath;
    const { game, dragon } = this;
    b.time += dt;
    if (b.time >= b.duration || dragon.dead) {
      b.voice?.stop();
      this.breath = null;
      return;
    }
    const mouth = dragon.mouthWorld(this.mouth);
    const want = this.toPlayer.subVectors(this.playerChest(), mouth).normalize();
    const facing = dragon.facing();
    if (want.dot(facing) < AIM_COS) want.copy(facing);
    this.aim.lerp(want, 1 - Math.exp(-AIM_EASE * dt)).normalize();

    b.voice?.setPosition(mouth);
    b.emit += dt * FLAME_RATE;
    for (; b.emit >= 1; b.emit--) game.fx?.fire(mouth, this.aim);

    b.tick -= dt;
    if (b.tick <= 0 && this.playerInCone(mouth)) {
      b.tick = BREATH_TICK;
      game.player.damage(BREATH_TICK_DAMAGE, 'dragon');
    }
    b.scorch -= dt;
    if (b.scorch <= 0) {
      b.scorch = SCORCH_INTERVAL;
      const hit = game.world.raycast(mouth, this.aim, BREATH_RANGE);
      if (hit) burnBlocks(game, hit.point, SCORCH_RADIUS);
    }
  }

  playerInCone(mouth) {
    const to = this.toPlayer.subVectors(this.playerChest(), mouth);
    const dist = to.length();
    if (dist > BREATH_RANGE || this.game.player.dead) return false;
    if (to.dot(this.aim) < dist * CONE_COS) return false;
    const block = this.game.world.raycast(mouth, to, dist, true);
    return !block;
  }

  updateVolley(dt) {
    const v = this.volley;
    v.timer -= dt;
    if (v.timer > 0) return;
    const { game, dragon } = this;
    const mouth = dragon.mouthWorld(this.mouth);
    const aim = this.playerChest();
    const flight = mouth.distanceTo(aim) / FIREBALL_SPEED;
    aim.addScaledVector(game.player.velocity, flight * LEAD);
    const velocity = aim.sub(mouth).normalize().multiplyScalar(FIREBALL_SPEED);
    game.projectiles?.shoot('fireball', mouth, velocity, { owner: dragon, damage: FIREBALL_DAMAGE });
    v.left--;
    v.timer = VOLLEY_GAP;
    if (v.left <= 0) this.volley = null;
  }

  // The blow lands at a fixed moment of the move, if the player is then within reach of the head or tail.
  updateMelee(dt) {
    const m = this.melee;
    const spec = MELEE[m.kind];
    m.time += dt;
    if (!m.struck && m.time >= spec.hit) {
      m.struck = true;
      const from = m.kind === 'bite' ? this.dragon.mouthWorld(this.mouth) : this.dragon.tailWorld(this.mouth);
      const player = this.game.player;
      if (!player.dead && from.distanceTo(this.playerChest()) < spec.reach) {
        player.damage(spec.damage, 'dragon');
        const away = this.toPlayer.subVectors(player.position, this.dragon.position).setY(0).normalize();
        player.knockback(away.multiplyScalar(spec.push).setY(spec.lift));
      }
      this.game.audio?.play('swing', { pos: from, pitch: 0.45 });
    }
    if (m.time >= spec.time) this.melee = null;
  }
}
