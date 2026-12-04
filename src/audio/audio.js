// Game audio on Web Audio. Muted by default (house rule): the context is only created once settings.sound is
// on and the player has clicked or pressed a key, and it is suspended again whenever sound is turned off.
// Graph: voices -> sfx bus -> (reverb send) -> world filter (under-water muffle) -> master -> limiter -> out;
// ambience beds -> world filter; UI sounds -> master.
import * as THREE from 'three';
import { Rng } from '../core/rng.js';
import { SOUNDS, DEFAULTS, resolveName } from './sounds.js';
import { Bank, toBuffer } from './bank.js';
import { Voices, moveListener } from './voices.js';
import { Ambience } from './ambience.js';
import { Reactions } from './reactions.js';
import { reverbImpulse } from './synth/dsp.js';

const MAX_VOICES = 24;
const GESTURES = ['pointerdown', 'keydown'];
const VOLUME_TIME = 0.03;
const SUSPEND_DELAY_MS = 250;
// The same sound twice within this window and radius is one sound (an event and its caller both asking).
const REPEAT_WINDOW = 0.05;
const REPEAT_RADIUS = 2;
const OPEN_HZ = 20000;
const UNDERWATER_HZ = 450;
const MUFFLE_TIME = 0.08;
const REVERB_SECONDS = 2.4;
const REVERB_TAU = 0.55;
const REVERB_SEED = 0x7e7b;
const REVERB_OPEN = 0.05;
const REVERB_CAVE = 0.45;
const LIMITER = { threshold: -6, knee: 6, ratio: 12, attack: 0.003, release: 0.25 };

export class Audio {
  constructor(game) {
    this.game = game;
    this.ctx = null;
    this.listenerPos = new THREE.Vector3();
    this.forward = new THREE.Vector3();
    this.up = new THREE.Vector3();
    this.recent = new Map();
    this.warned = new Set();
    this.reactions = new Reactions(this, game);

    const wake = () => this.wake();
    for (const type of GESTURES) addEventListener(type, wake, { capture: true });
    game.events.on('settings:changed', ({ key }) => {
      if (key === 'sound' || key === 'volume') this.applyVolume();
    });
  }

  get enabled() {
    return this.game.settings.get('sound');
  }

  // Runs inside user gestures (and the settings click that turns sound on), so the browser lets it start.
  wake() {
    if (!this.enabled) return;
    if (!this.ctx) this.create();
    else if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  create() {
    try {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
    } catch (error) {
      console.warn('audio: Web Audio unavailable:', error.message);
      return;
    }
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    const limiter = ctx.createDynamicsCompressor();
    for (const [k, v] of Object.entries(LIMITER)) limiter[k].value = v;
    this.master.connect(limiter).connect(ctx.destination);

    this.muffle = ctx.createBiquadFilter();
    this.muffle.type = 'lowpass';
    this.muffle.frequency.value = OPEN_HZ;
    this.muffle.connect(this.master);

    this.buses = { sfx: ctx.createGain(), ui: ctx.createGain() };
    this.buses.sfx.connect(this.muffle);
    this.buses.ui.connect(this.master);
    const reverb = ctx.createConvolver();
    reverb.buffer = toBuffer(ctx, ...reverbImpulse(ctx.sampleRate, REVERB_SECONDS, new Rng(REVERB_SEED), REVERB_TAU));
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = REVERB_OPEN;
    this.buses.sfx.connect(this.reverbSend).connect(reverb).connect(this.muffle);

    this.bank = new Bank(ctx);
    this.voices = new Voices(ctx, MAX_VOICES, this.listenerPos);
    this.ambience = new Ambience(this, this.muffle);
    this.applyVolume();
  }

  applyVolume() {
    const on = this.enabled;
    if (on) this.wake();
    if (!this.ctx) return;
    const level = on ? this.game.settings.get('volume') : 0;
    this.master.gain.setTargetAtTime(level, this.ctx.currentTime, VOLUME_TIME);
    if (on) return;
    // Muted: fade, drop what is playing, then stop the audio thread so silence costs no CPU.
    this.voices.stopAll();
    setTimeout(() => {
      if (!this.enabled) this.ctx.suspend();
    }, SUSPEND_DELAY_MS);
  }

  get running() {
    return this.ctx?.state === 'running';
  }

  // name: a catalog name, or 'dig' | 'break' | 'place' resolved by opts.block (a block id).
  // opts: {pos: {x,y,z} for a 3D sound, volume, pitch, block, loop}. Returns a voice ({stop, setPosition}) or null.
  play(name, { pos, volume = 1, pitch = 1, block, loop = false } = {}) {
    if (!this.running) return null;
    const key = resolveName(name, block);
    const entry = SOUNDS[key];
    if (!entry) {
      this.warnOnce(key);
      return null;
    }
    if (this.isRepeat(key, pos)) return null;
    if (entry.layers) {
      let first = null;
      for (const layer of entry.layers) {
        const v = this.play(layer.name, { pos, volume: volume * (layer.volume ?? 1), pitch: pitch * (layer.rate ?? 1), loop });
        first ??= v;
      }
      return first;
    }
    const buffer = this.bank.pick(key);
    if (!buffer) return null;
    const jitter = entry.jitter ?? DEFAULTS.jitter;
    return this.voices.start({
      buffer,
      rate: pitch * (entry.rate ?? DEFAULTS.rate) * (1 + (Math.random() * 2 - 1) * jitter),
      gain: volume * (entry.volume ?? DEFAULTS.volume),
      pos,
      ref: entry.ref ?? DEFAULTS.ref,
      priority: entry.priority ?? DEFAULTS.priority,
      bus: this.buses[entry.bus ?? DEFAULTS.bus],
      loop,
    });
  }

  isRepeat(key, pos) {
    const now = this.ctx.currentTime;
    const last = this.recent.get(key);
    const near = (a, b) => (!a && !b) || (a && b && Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < REPEAT_RADIUS);
    if (last && now - last.time < REPEAT_WINDOW && near(last.pos, pos)) return true;
    this.recent.set(key, { time: now, pos: pos && { x: pos.x, y: pos.y, z: pos.z } });
    return false;
  }

  warnOnce(key) {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    console.warn(`audio: no sound named ${key}`);
  }

  update(dt) {
    if (!this.running) return;
    const camera = this.game.camera;
    this.listenerPos.copy(camera.position);
    camera.getWorldDirection(this.forward);
    this.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    moveListener(this.ctx.listener, this.listenerPos, this.forward, this.up);

    const now = this.ctx.currentTime;
    const underwater = this.game.render.uniforms.uUnderwater.value > 0.5;
    this.muffle.frequency.setTargetAtTime(underwater ? UNDERWATER_HZ : OPEN_HZ, now, MUFFLE_TIME);
    this.ambience.update(dt, this.listenerPos);
    const wet = REVERB_OPEN + (REVERB_CAVE - REVERB_OPEN) * this.ambience.cave;
    this.reverbSend.gain.setTargetAtTime(wet, now, MUFFLE_TIME);
    this.reactions.update(dt, this.listenerPos);
  }
}
