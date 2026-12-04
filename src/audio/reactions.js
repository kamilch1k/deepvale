// Sounds the audio system plays by itself: game events (blocks, pain, pickups, crafting, mob hits and deaths,
// dragon roars), idle calls of nearby mobs, the bow's creak while drawn, and splashes when the player drops into water.
const PROBE = { x: 0, y: 0, z: 0 };

// Per mob kind: idle call and its chance per second within earshot, then hurt and death calls.
const MOB_CALLS = {
  undead: {
    idle: { name: 'undead_groan', chance: 0.12 },
    hurt: { name: 'undead_groan', pitch: 1.25, volume: 0.8 },
    death: { name: 'undead_groan', pitch: 0.8 },
  },
  crawler: {
    idle: { name: 'crawler_chitter', chance: 0.15 },
    hurt: { name: 'crawler_screech' },
    death: { name: 'crawler_screech', pitch: 0.75 },
  },
  deer: {
    idle: { name: 'deer', chance: 0.04 },
    hurt: { name: 'deer_bleat' },
    death: { name: 'deer_bleat', pitch: 0.85 },
  },
  wolf: {
    idle: { name: 'wolf_growl', chance: 0.08 },
    hurt: { name: 'wolf_growl', pitch: 1.3 },
    death: { name: 'wolf_growl', pitch: 0.8 },
  },
  dragon: {
    hurt: { name: 'dragon_growl' },
    death: { name: 'dragon_roar', pitch: 0.75 },
  },
};
const IDLE_INTERVAL = 1;
const IDLE_RANGE = 32;
const HURT_VOLUME_BASE = 0.5;
const HURT_VOLUME_PER_POINT = 0.1;
const SPLASH_MIN_SPEED = 2;
const SPLASH_FULL_SPEED = 12;
// A drawn string let go early cuts its creak fast so the release twang stands clear.
const DRAW_CUT_FADE = 0.03;

function centre(x, y, z) {
  PROBE.x = x + 0.5;
  PROBE.y = y + 0.5;
  PROBE.z = z + 0.5;
  return PROBE;
}

function chest(mob) {
  PROBE.x = mob.position.x;
  PROBE.y = mob.position.y + (mob.height ?? 1) * 0.6;
  PROBE.z = mob.position.z;
  return PROBE;
}

export class Reactions {
  constructor(audio, game) {
    this.audio = audio;
    this.game = game;
    this.idleTimer = IDLE_INTERVAL;
    this.wasInWater = false;
    this.wasDrawing = false;
    this.drawVoice = null;
    const on = (name, fn) => game.events.on(name, fn);
    const play = (name, opts) => audio.play(name, opts);

    on('block:broken', ({ x, y, z, id }) => play('break', { pos: centre(x, y, z), block: id }));
    on('block:placed', ({ x, y, z, id }) => play('place', { pos: centre(x, y, z), block: id }));
    on('player:hurt', ({ amount }) => {
      play('hurt', { volume: Math.min(1, HURT_VOLUME_BASE + amount * HURT_VOLUME_PER_POINT) });
    });
    on('player:died', () => play('body_fall'));
    on('item:picked', () => play('pickup'));
    on('craft', () => play('craft'));
    on('ui:open', () => play('click'));
    on('ui:close', () => play('click'));
    on('dragon:roar', ({ pos }) => play('dragon_roar', { pos }));
    on('mob:hurt', ({ mob }) => {
      play('hit', { pos: chest(mob) });
      this.call(mob, 'hurt');
    });
    on('mob:killed', ({ mob }) => {
      this.call(mob, 'death');
      play('body_fall', { pos: mob.position, pitch: mob.kind === 'dragon' ? 0.5 : 1 });
    });
  }

  call(mob, what) {
    const call = MOB_CALLS[mob.kind]?.[what];
    if (call) this.audio.play(call.name, { pos: chest(mob), pitch: call.pitch, volume: call.volume });
  }

  update(dt, listener) {
    this.idleTimer -= dt;
    if (this.idleTimer <= 0) {
      this.idleTimer = IDLE_INTERVAL;
      this.idleCalls(listener);
    }
    this.checkSplash();
    this.checkBowDraw();
  }

  checkBowDraw() {
    const drawing = this.game.interact?.drawing ?? false;
    if (drawing === this.wasDrawing) return;
    this.wasDrawing = drawing;
    if (drawing) {
      this.drawVoice = this.audio.play('bow_draw');
      return;
    }
    this.drawVoice?.stop(DRAW_CUT_FADE);
    this.drawVoice = null;
  }

  idleCalls(listener) {
    for (const mob of this.game.mobs?.list ?? []) {
      const idle = MOB_CALLS[mob.kind]?.idle;
      if (!idle || mob.dead || mob.position.distanceTo(listener) > IDLE_RANGE) continue;
      if (Math.random() < idle.chance * IDLE_INTERVAL) this.call(mob, 'idle');
    }
  }

  checkSplash() {
    const player = this.game.player;
    const entered = player.inWater && !this.wasInWater;
    this.wasInWater = player.inWater;
    const speed = -player.velocity.y;
    if (!entered || speed < SPLASH_MIN_SPEED) return;
    this.audio.play('splash', { pos: player.position, volume: Math.min(1, speed / SPLASH_FULL_SPEED + 0.3) });
  }
}
