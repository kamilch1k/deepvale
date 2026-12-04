// AudioBuffers for every catalog entry: CC0 samples decoded from public/sfx, procedural recipes rendered
// once in small idle steps after the context starts (or on first use if a sound is needed sooner).
import { Rng } from '../core/rng.js';
import { SOUNDS, DEFAULTS } from './sounds.js';

const SFX_DIR = 'sfx/';
const RENDER_SEED = 0x5eed;
const PRERENDER_GAP_MS = 15;

export function toBuffer(ctx, ...channels) {
  const buffer = ctx.createBuffer(channels.length, channels[0].length, ctx.sampleRate);
  channels.forEach((data, i) => buffer.copyToChannel(data, i));
  return buffer;
}

export class Bank {
  constructor(ctx) {
    this.ctx = ctx;
    this.rng = new Rng(RENDER_SEED);
    this.buffers = new Map();
    this.last = new Map();
    this.loadSamples();
    this.prerender();
  }

  loadSamples() {
    // Several entries share files (gravel and dirt steps reuse sand), so each file is fetched once.
    const files = new Map();
    const decode = (file) => {
      if (!files.has(file)) files.set(file, this.decode(file));
      return files.get(file);
    };
    for (const [key, entry] of Object.entries(SOUNDS)) {
      if (!entry.samples) continue;
      Promise.all(entry.samples.map(decode))
        .then((list) => this.buffers.set(key, list))
        .catch((error) => console.warn(`audio: could not load ${key}:`, error.message));
    }
  }

  async decode(file) {
    const response = await fetch(`${SFX_DIR}${file}.ogg`);
    if (!response.ok) throw new Error(`${file} HTTP ${response.status}`);
    return this.ctx.decodeAudioData(await response.arrayBuffer());
  }

  // One variant per idle step, so the long recipes (dragon roar) never stall a frame for long.
  prerender() {
    const queue = [];
    for (const [key, entry] of Object.entries(SOUNDS)) {
      if (entry.synth) for (let v = 0; v < (entry.variants ?? DEFAULTS.variants); v++) queue.push(key);
    }
    const next = () => {
      const key = queue.shift();
      if (!key) return;
      this.renderOne(key);
      setTimeout(next, PRERENDER_GAP_MS);
    };
    setTimeout(next, PRERENDER_GAP_MS);
  }

  renderOne(key) {
    const entry = SOUNDS[key];
    const list = this.buffers.get(key) ?? [];
    if (list.length < (entry.variants ?? DEFAULTS.variants)) {
      list.push(toBuffer(this.ctx, entry.synth(this.ctx.sampleRate, this.rng)));
      this.buffers.set(key, list);
    }
    return list;
  }

  // A random variant, never the same one twice in a row; null while a sample is still loading.
  pick(key) {
    const list = this.buffers.get(key) ?? (SOUNDS[key].synth ? this.renderOne(key) : null);
    if (!list) return null;
    let i = Math.floor(Math.random() * list.length);
    if (list.length > 1 && i === this.last.get(key)) i = (i + 1) % list.length;
    this.last.set(key, i);
    return list[i];
  }
}
