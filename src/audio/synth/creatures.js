// Creature and player voices (a sawtooth glottal source with jitter, roughness and breath noise, shaped by
// swept formant band-passes) and the dragon's fire. Recipes: (sr, rng) -> mono Float32Array, peak-normalised.
import {
  TAU, bell, lerp, samples, noise, brown, biquad, formants, shape, osc, wobble, mixInto, saturate, finish, grains,
} from './dsp.js';
import { thump } from './foley.js';

const JITTER_RATE = 9;
// The roar's saturated rasp is kept below this, so it sounds huge rather than hissy.
const ROAR_TOP_HZ = 3800;

// o: {seconds, pitch(t), jitter, rough: {depth, rate}, breath, bands: [{f, q, g}], drive, env: [[t, g]]}
export function voice(sr, rng, o) {
  const wob = wobble(sr, o.seconds, rng, JITTER_RATE, o.jitter);
  const last = wob.length - 1;
  const src = osc(sr, o.seconds, (t) => o.pitch(t) * wob[Math.min(last, Math.round(t * sr))], 'saw');
  if (o.rough) {
    const { depth, rate } = o.rough;
    for (let i = 0; i < src.length; i++) {
      src[i] *= 1 - depth * 0.5 * (1 + Math.sin((TAU * rate * i * wob[i]) / sr));
    }
  }
  mixInto(src, noise(sr, o.seconds, rng), o.breath);
  const out = formants(src, sr, o.bands);
  if (o.drive) saturate(out, o.drive);
  return finish(shape(out, sr, o.env), sr);
}

// Player pain: a short chesty "uh" over a body blow.
export function grunt(sr, rng) {
  const seconds = 0.24;
  const base = lerp(150, 175, rng.next());
  const out = voice(sr, rng, {
    seconds,
    pitch: (t) => base * lerp(1, 0.75, t / seconds),
    jitter: 0.03,
    rough: { depth: 0.15, rate: 40 },
    breath: 0.5,
    bands: [{ f: 650, q: 6, g: 1 }, { f: 1080, q: 8, g: 0.6 }, { f: 2500, q: 10, g: 0.25 }],
    drive: 1.5,
    env: [[0, 0], [0.015, 1], [seconds * 0.5, 0.6], [seconds, 0]],
  });
  return finish(mixInto(out, thump(sr, rng, 90, 0.15), 0.5), sr);
}

export function undeadGroan(sr, rng) {
  const seconds = lerp(1.3, 1.9, rng.next());
  const base = lerp(68, 88, rng.next());
  const x = (t) => t / seconds;
  return voice(sr, rng, {
    seconds,
    pitch: (t) => base * (1 + 0.12 * Math.sin(TAU * 0.7 * t)) * (1 - 0.15 * x(t)),
    jitter: 0.06,
    rough: { depth: 0.6, rate: 27 },
    breath: 0.7,
    bands: [
      { f: (t) => lerp(540, 360, x(t)), q: 5, g: 1 },
      { f: (t) => lerp(960, 720, x(t)), q: 6, g: 0.6 },
      { f: 2400, q: 8, g: 0.18 },
    ],
    drive: 2,
    env: [[0, 0], [seconds * 0.25, 1], [seconds * 0.7, 0.8], [seconds, 0]],
  });
}

export function crawlerScreech(sr, rng) {
  const seconds = lerp(0.55, 0.8, rng.next());
  return voice(sr, rng, {
    seconds,
    pitch: (t) => 700 + 650 * bell(t / seconds),
    jitter: 0.1,
    rough: { depth: 0.8, rate: 68 },
    breath: 1.2,
    bands: [{ f: 2600, q: 4, g: 1 }, { f: 4100, q: 6, g: 0.5 }, { f: 1200, q: 3, g: 0.4 }],
    drive: 3,
    env: [[0, 0], [0.04, 1], [seconds * 0.6, 0.7], [seconds, 0]],
  });
}

// Fast mandible clicking of a cave crawler stalking.
export function crawlerChitter(sr, rng) {
  const seconds = lerp(0.4, 0.7, rng.next());
  const out = samples(sr, seconds);
  const rate = lerp(22, 32, rng.next());
  for (let t = 0; t < seconds - 0.01; t += (1 + (rng.next() - 0.5) * 0.4) / rate) {
    out[Math.round(t * sr)] = lerp(0.5, 1, rng.next());
  }
  const body = formants(out, sr, [{ f: 3200, q: 9, g: 1 }, { f: 1700, q: 7, g: 0.6 }]);
  return finish(shape(body, sr, [[0, 0.3], [seconds * 0.3, 1], [seconds, 0.2]]), sr);
}

// Deer alarm snort: two sharp nasal blasts.
export function deerSnort(sr, rng) {
  const seconds = 0.5;
  const out = samples(sr, seconds);
  for (const start of [0, lerp(0.16, 0.22, rng.next())]) {
    const blast = biquad(noise(sr, 0.16, rng), sr, 'bandpass', (t) => 900 - 1800 * t, 1.4);
    mixInto(out, shape(blast, sr, [[0, 0], [0.01, 1], [0.16, 0]]), 1, start * sr);
  }
  return finish(out, sr);
}

export function deerBleat(sr, rng) {
  const seconds = lerp(0.4, 0.55, rng.next());
  return voice(sr, rng, {
    seconds,
    pitch: (t) => lerp(520, 420, t / seconds) * (1 + 0.04 * Math.sin(TAU * 11 * t)),
    jitter: 0.03,
    breath: 0.3,
    bands: [{ f: 820, q: 6, g: 1 }, { f: 1550, q: 8, g: 0.6 }, { f: 2900, q: 10, g: 0.25 }],
    env: [[0, 0], [0.03, 1], [seconds * 0.7, 0.7], [seconds, 0]],
  });
}

export function wolfGrowl(sr, rng) {
  const seconds = lerp(0.9, 1.3, rng.next());
  return voice(sr, rng, {
    seconds,
    pitch: (t) => lerp(58, 70, bell(t / seconds)),
    jitter: 0.07,
    rough: { depth: 0.9, rate: 33 },
    breath: 0.6,
    bands: [{ f: 380, q: 4, g: 1 }, { f: 850, q: 5, g: 0.5 }, { f: 2000, q: 6, g: 0.15 }],
    drive: 2.5,
    env: [[0, 0], [0.15, 1], [seconds * 0.8, 0.8], [seconds, 0]],
  });
}

// Layered dragon roar: a rough low growl through opening jaw formants, formant-filtered noise for the
// throat rasp, and a sub rumble for chest size.
export function dragonRoar(sr, rng, seconds = 2.8) {
  const x = (t) => Math.min(1, t / (seconds * 0.85));
  const env = [[0, 0], [Math.min(0.3, seconds * 0.15), 1], [seconds * 0.6, 0.9], [seconds, 0]];
  const growl = voice(sr, rng, {
    seconds,
    pitch: (t) => 40 + 28 * bell(x(t)),
    jitter: 0.08,
    rough: { depth: 0.7, rate: 21 },
    breath: 0.8,
    bands: [
      { f: (t) => 280 + 420 * bell(x(t)), q: 3, g: 1 },
      { f: (t) => 780 + 520 * bell(x(t)), q: 4, g: 0.7 },
      { f: 2300, q: 5, g: 0.3 },
      { f: 3400, q: 6, g: 0.12 },
    ],
    drive: 3,
    env,
  });
  const rasp = biquad(noise(sr, seconds, rng), sr, 'bandpass', (t) => 500 + 700 * bell(x(t)), 1.8);
  mixInto(growl, shape(rasp, sr, env), 0.35);
  const sub = shape(osc(sr, seconds, (t) => 30 + 10 * bell(x(t))), sr, env);
  mixInto(growl, sub, 0.45);
  return finish(biquad(saturate(growl, 1.3), sr, 'lowpass', ROAR_TOP_HZ), sr);
}

// Flame jet: dark noise through a flickering band with crackling embers on top.
export function fireBreath(sr, rng) {
  const seconds = 1.8;
  const flicker = wobble(sr, seconds, rng, 6, 0.35);
  const roar = biquad(brown(sr, seconds, rng), sr, 'bandpass', (t) => 520 * flicker[Math.round(t * sr)], 0.8);
  biquad(roar, sr, 'lowpass', 2200);
  const embers = biquad(grains(sr, seconds, rng, { count: 60, length: [0.001, 0.004], spread: 1.2 }), sr, 'highpass', 2500);
  mixInto(roar, embers, 0.4);
  return finish(shape(roar, sr, [[0, 0], [0.2, 1], [seconds - 0.5, 0.9], [seconds, 0]]), sr);
}

export function fireballWhoosh(sr, rng) {
  const seconds = 0.9;
  const out = biquad(noise(sr, seconds, rng), sr, 'bandpass', (t) => 300 + 900 * bell(t / seconds), 1.4);
  for (let i = 0; i < out.length; i++) out[i] *= 0.7 + 0.3 * Math.sin((TAU * 14 * i) / sr);
  return finish(shape(out, sr, [[0, 0], [seconds * 0.5, 1], [seconds, 0]]), sr);
}

export function explosion(sr, rng) {
  const seconds = 1.8;
  const boom = osc(sr, seconds, (t) => 28 + 45 * Math.exp(-t * 4));
  shape(boom, sr, [[0, 0], [0.01, 1], [0.6, 0.25], [seconds, 0]]);
  const blast = biquad(noise(sr, seconds, rng), sr, 'lowpass', (t) => 200 + 2800 * Math.exp(-t * 5));
  shape(blast, sr, [[0, 0], [0.005, 1], [0.5, 0.2], [seconds, 0]]);
  const crackle = biquad(grains(sr, seconds, rng, { count: 50, length: [0.002, 0.01], spread: 0.5 }), sr, 'bandpass', 1500, 0.8);
  mixInto(boom, blast, 0.9);
  mixInto(boom, crackle, 0.3);
  return finish(saturate(boom, 2), sr);
}
