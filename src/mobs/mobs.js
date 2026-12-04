// The mob manager (game.mobs): owns every living creature, spawns ground mobs (spawner.js) and roost
// dragons (roosts.js), answers weapon rays, and turns damage into hurt events, deaths and loot.
import * as THREE from 'three';
import { Undead } from './undead.js';
import { Crawler } from './crawler.js';
import { Deer } from './deer.js';
import { Dragon } from './dragon.js';
import { Spawner } from './spawner.js';
import { Roosts } from './roosts.js';
import { rayMob } from './hitTest.js';
import { mobDrops } from '../items/loot.js';

const KINDS = { undead: Undead, crawler: Crawler, deer: Deer };
const DESPAWN_RANGE = 96;
// A corpse that never cleans itself up (a kind without its own decay) goes after this long.
const CORPSE_LIMIT = 90;
const DROP_HEIGHT = 0.5;

const dropPos = new THREE.Vector3();

export class Mobs {
  constructor(game) {
    this.game = game;
    this.list = [];
    this.kinds = KINDS;
    this.deathClock = new WeakMap();
    this.spawner = new Spawner(game, this);
    this.roosts = new Roosts(game, this);
  }

  /** Dragon roost respawn timers, as plain data for the save file. */
  get dragonState() {
    return this.roosts.state();
  }

  set dragonState(state) {
    this.roosts.restore(state);
  }

  /**
   * Creates a mob of `kind` with its feet at `pos` (any {x, y, z}, copied); a dragon takes `pos` as its
   * roost (for tests and shots).
   */
  spawn(kind, pos) {
    const Kind = kind === 'dragon' ? Dragon : KINDS[kind];
    return this.add(new Kind(this.game, new THREE.Vector3(pos.x, pos.y, pos.z)));
  }

  /** Adds an already built mob (the dragon) to the world. */
  add(mob) {
    this.list.push(mob);
    this.game.scene.add(mob.object3d);
    return mob;
  }

  /** The nearest living mob the unit ray (origin, dir) hits within `range`, unless a block is in front. */
  hitScan(origin, dir, range) {
    const block = this.game.world.raycast(origin, dir, range, true);
    let reach = block ? block.dist : range;
    let hit = null;
    for (const mob of this.list) {
      if (mob.dead) continue;
      const t = mob.rayDistance ? mob.rayDistance(origin, dir, reach) : rayMob(origin, dir, mob);
      if (t < reach) {
        reach = t;
        hit = mob;
      }
    }
    return hit;
  }

  /** Hurts a mob (pushed away from `fromPos`, null for hazards); a killing blow drops its loot. */
  damage(mob, amount, fromPos) {
    if (mob.dead) return;
    const before = mob.health;
    mob.hurt(amount, fromPos);
    const taken = before - mob.health;
    if (taken <= 0) return;
    this.game.events.emit('mob:hurt', { mob, amount: taken });
    if (mob.dead) this.kill(mob);
  }

  kill(mob) {
    dropPos.copy(mob.position);
    dropPos.y += mob.height * DROP_HEIGHT;
    for (const { item, count } of mobDrops(mob.kind)) this.game.drops?.spawn(item, count, dropPos);
    this.game.events.emit('mob:killed', { mob, kind: mob.kind });
  }

  update(dt) {
    this.spawner.update(dt);
    this.roosts.update(dt);
    const p = this.game.player.position;
    for (const mob of this.list) {
      const far = Math.hypot(mob.position.x - p.x, mob.position.z - p.z) > DESPAWN_RANGE;
      // Living dragons belong to their roost, which puts them away itself.
      if (far && (mob.dead || mob.kind !== 'dragon')) mob.remove = true;
      if (mob.dead) this.ageCorpse(mob, dt);
      if (!mob.remove) mob.update(dt);
    }
    if (this.list.some((m) => m.remove)) this.sweep();
  }

  ageCorpse(mob, dt) {
    const age = (this.deathClock.get(mob) ?? 0) + dt;
    this.deathClock.set(mob, age);
    if (age > CORPSE_LIMIT) mob.remove = true;
  }

  sweep() {
    this.list = this.list.filter((mob) => {
      if (!mob.remove) return true;
      this.game.scene.remove(mob.object3d);
      mob.dispose?.();
      return false;
    });
  }
}
