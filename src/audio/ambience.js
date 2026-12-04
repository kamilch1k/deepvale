// Ambience: wind beds (stronger high up, in gusts), cave rumble underground, and wildlife one-shots placed
// around the listener (birds by day near trees, crickets and owls at night, drips and creaks).
// It also senses the surroundings for the mixer: `cave` (0 open sky .. 1 deep underground).
import { BLOCKS } from '../blocks/registry.js';
import { SEA_LEVEL } from '../world/constants.js';
import { Rng } from '../core/rng.js';
import { noise } from './synth/dsp.js';
import { toBuffer } from './bank.js';

const NOISE_LOOP_S = 4;
const NOISE_SEED = 0xa1b;
const SENSE_INTERVAL = 0.5;
const FOREST_INTERVAL = 2;
const FOREST_RADII = [5, 11];
const FOREST_SAMPLES = 8;
// Depth below the generated ground (m) over which a covered spot turns from overhang into cave.
const CAVE_DEPTH_START = 3;
const CAVE_DEPTH_FULL = 10;
const CAVE_RATE = 1.5;
const LEVEL_TIME = 0.6;

const WIND_BASE = 0.05;
const WIND_HIGH = 0.2;
const WIND_FLOOR = 12;
const WIND_SPAN = 50;
const WIND_BAND = [260, 720];
const WIND_Q = 0.6;
const WHISTLE_HZ = 1500;
const WHISTLE_Q = 5;
const WHISTLE_LEVEL = 0.06;
const GUST_HOLD = [2, 6];
const GUST_RATE = 0.6;
const RUMBLE_HZ = 90;
const RUMBLE_LEVEL = 0.14;

// every: seconds between calls at full activity; dist / lift: where around the listener they sound.
const CALLS = {
  bird: { every: [1.5, 5], dist: [10, 28], lift: [3, 9], activity: (e) => e.day * e.open * (0.25 + 0.75 * e.forest) },
  cricket: { every: [0.3, 1.2], dist: [4, 16], lift: [-1, 0.5], activity: (e) => e.night * e.open * (1 - 0.8 * e.height) },
  owl: { every: [15, 40], dist: [20, 40], lift: [4, 10], activity: (e) => e.night * e.open * e.forest },
  tree_creak: { every: [8, 20], dist: [6, 18], lift: [2, 6], activity: (e) => e.open * e.forest * e.gust },
  drip: { every: [0.8, 3.5], dist: [2, 10], lift: [-1, 4], activity: (e) => e.cave },
};
const MIN_ACTIVITY = 0.05;

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const between = ([a, b]) => a + (b - a) * Math.random();

export class Ambience {
  constructor(audio, bus) {
    this.audio = audio;
    this.game = audio.game;
    const ctx = audio.ctx;
    this.ctx = ctx;
    this.env = { day: 1, night: 0, open: 1, cave: 0, forest: 0, height: 0, gust: 0.5 };
    this.cave = 0;
    this.caveTarget = 0;
    this.gustTarget = 0.5;
    this.gustTimer = 0;
    this.senseTimer = 0;
    this.forestTimer = 0;
    this.timers = Object.fromEntries(Object.entries(CALLS).map(([name, c]) => [name, between(c.every)]));
    this.pos = { x: 0, y: 0, z: 0 };

    const loop = toBuffer(ctx, noise(ctx.sampleRate, NOISE_LOOP_S, new Rng(NOISE_SEED)));
    this.windBand = this.filter('bandpass', WIND_BAND[0], WIND_Q);
    this.wind = this.bed(loop, 0, this.windBand, bus);
    this.whistle = this.bed(loop, NOISE_LOOP_S / 3, this.filter('bandpass', WHISTLE_HZ, WHISTLE_Q), bus);
    this.rumble = this.bed(loop, (NOISE_LOOP_S * 2) / 3, this.filter('lowpass', RUMBLE_HZ, 1), bus);
  }

  filter(type, frequency, Q) {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = frequency;
    f.Q.value = Q;
    return f;
  }

  // A looping noise source through a filter into its own gain; starts silent.
  bed(buffer, offset, filter, bus) {
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    source.connect(filter).connect(gain).connect(bus);
    source.start(0, offset);
    return gain;
  }

  update(dt, listener) {
    this.senseTimer -= dt;
    if (this.senseTimer <= 0) {
      this.senseTimer = SENSE_INTERVAL;
      this.sense(listener);
    }
    this.cave += (this.caveTarget - this.cave) * Math.min(1, dt * CAVE_RATE);
    this.updateGust(dt);
    this.updateBeds();
    this.updateCalls(dt, listener);
  }

  sense(p) {
    const { world, render } = this.game;
    const x = Math.floor(p.x);
    const y = Math.floor(p.y);
    const z = Math.floor(p.z);
    const depth = world.terrain.height(x, z) - p.y;
    this.caveTarget = world.skyExposed(x, y, z) ? 0 : smoothstep(CAVE_DEPTH_START, CAVE_DEPTH_FULL, depth);
    const daylight = render.uniforms.uDaylight.value;
    const e = this.env;
    e.cave = this.cave;
    e.open = 1 - this.cave;
    e.day = smoothstep(0.15, 0.45, daylight);
    e.night = 1 - smoothstep(0.05, 0.25, daylight);
    e.height = smoothstep(WIND_FLOOR, WIND_FLOOR + WIND_SPAN, p.y - SEA_LEVEL);
    this.forestTimer -= SENSE_INTERVAL;
    if (this.forestTimer <= 0) {
      this.forestTimer = FOREST_INTERVAL;
      e.forest = this.forestAround(x, z);
    }
  }

  // Share of nearby ground columns topped by tree leaves.
  forestAround(x, z) {
    const world = this.game.world;
    let leafy = 0;
    let total = 0;
    for (const r of FOREST_RADII) {
      for (let i = 0; i < FOREST_SAMPLES; i++) {
        const a = (i / FOREST_SAMPLES) * Math.PI * 2;
        const sx = x + Math.round(Math.cos(a) * r);
        const sz = z + Math.round(Math.sin(a) * r);
        if (!world.isLoaded(sx, sz)) continue;
        const block = BLOCKS[world.getId(sx, world.surfaceY(sx, sz), sz)];
        total++;
        if (block.sway && block.shape === 'cube') leafy++;
      }
    }
    return total ? leafy / total : 0;
  }

  updateGust(dt) {
    this.gustTimer -= dt;
    if (this.gustTimer <= 0) {
      this.gustTimer = between(GUST_HOLD);
      this.gustTarget = Math.random();
    }
    this.env.gust += (this.gustTarget - this.env.gust) * Math.min(1, dt * GUST_RATE);
  }

  updateBeds() {
    const e = this.env;
    const now = this.ctx.currentTime;
    const open = 1 - this.cave;
    const wind = (WIND_BASE + WIND_HIGH * e.height) * open * (0.5 + 0.5 * e.gust);
    this.wind.gain.setTargetAtTime(wind, now, LEVEL_TIME);
    this.windBand.frequency.setTargetAtTime(WIND_BAND[0] + (WIND_BAND[1] - WIND_BAND[0]) * e.gust, now, LEVEL_TIME);
    this.whistle.gain.setTargetAtTime(WHISTLE_LEVEL * e.height * e.gust * open, now, LEVEL_TIME);
    this.rumble.gain.setTargetAtTime(RUMBLE_LEVEL * this.cave, now, LEVEL_TIME);
  }

  updateCalls(dt, listener) {
    for (const [name, call] of Object.entries(CALLS)) {
      const activity = call.activity(this.env);
      if (activity < MIN_ACTIVITY) continue;
      this.timers[name] -= dt * activity;
      if (this.timers[name] > 0) continue;
      this.timers[name] = between(call.every);
      const angle = Math.random() * Math.PI * 2;
      const dist = between(call.dist);
      this.pos.x = listener.x + Math.cos(angle) * dist;
      this.pos.y = listener.y + between(call.lift);
      this.pos.z = listener.z + Math.sin(angle) * dist;
      this.audio.play(name, { pos: this.pos, volume: Math.min(1, activity * 1.5) });
    }
  }
}
