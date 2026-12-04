// One dragon per roost: wakes when the player comes within range of the roost, is put away when the
// player goes far off, and after a kill stays gone for a few in-game days.
import { Dragon } from './dragon.js';

const WAKE_RANGE = 160;
// Range past which a living dragon is put away (it wakes fresh on the next visit).
const SLEEP_RANGE = 220;
const CHECK_INTERVAL = 2;
const RESPAWN_DAYS = 3;

const roostKey = (r) => `${r.x},${r.z}`;

export class Roosts {
  constructor(game, mobs) {
    this.game = game;
    this.mobs = mobs;
    this.dragons = new Map();
    this.killedOnDay = new Map();
    this.days = 0;
    this.lastTime = null;
    this.timer = 0;
    game.events.on('mob:killed', ({ mob }) => this.onKilled(mob));
  }

  onKilled(mob) {
    for (const [key, { dragon }] of this.dragons) {
      if (dragon !== mob) continue;
      this.killedOnDay.set(key, this.days);
      this.dragons.delete(key);
    }
  }

  /** Days played and which roosts lost their dragon on which day, for the save file. */
  state() {
    return { days: this.days, killed: [...this.killedOnDay] };
  }

  restore({ days, killed }) {
    this.days = days;
    this.killedOnDay = new Map(killed);
  }

  // In-game days elapsed, counted from the sky clock so a pinned time of day stops it.
  advanceClock() {
    const t = this.game.render.timeOfDay;
    if (this.lastTime !== null) this.days += (t - this.lastTime + 1) % 1;
    this.lastTime = t;
  }

  update(dt) {
    this.advanceClock();
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = CHECK_INTERVAL;
    const p = this.game.player.position;
    for (const [key, { dragon, roost }] of this.dragons) {
      const far = Math.hypot(roost.x - p.x, roost.z - p.z) > SLEEP_RANGE;
      if (dragon.remove || far) {
        dragon.remove = true;
        this.dragons.delete(key);
      }
    }
    for (const roost of this.game.world.findStructures('roost', p.x, p.z, WAKE_RANGE)) {
      const key = roostKey(roost);
      if (this.dragons.has(key)) continue;
      const killed = this.killedOnDay.get(key);
      if (killed !== undefined && this.days - killed < RESPAWN_DAYS) continue;
      this.killedOnDay.delete(key);
      const dragon = new Dragon(this.game, roost);
      this.dragons.set(key, { dragon, roost });
      this.mobs.add(dragon);
    }
  }
}
